import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Step } from "./engine.ts";
import { runOk, type Shell } from "./shell.ts";

export async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return undefined;
	}
}

export async function exists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

/** Replace `{{name}}` placeholders. Unknown names are an error, so a typo can't ship silently. */
export function render(template: string, vars: Record<string, string>): string {
	return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, name: string) => {
		const value = vars[name];
		if (value === undefined) throw new Error(`template variable {{${name}}} has no value`);
		return value;
	});
}

async function writeAtomic(path: string, content: string, mode?: number): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const tmp = `${path}.launchpad-tmp`;
	await writeFile(tmp, content, mode === undefined ? {} : { mode });
	if (mode !== undefined) await chmod(tmp, mode);
	await rename(tmp, path);
}

interface ManagedFileOptions {
	id: string;
	title: string;
	path: string;
	content: string;
	mode?: number;
	/** Root-owned path: written with sudo. */
	sudo?: Shell;
	/** Keep a copy of a pre-existing unmanaged file at `<path>.pre-launchpad`. */
	backup?: boolean;
}

/** A file Launchpad owns entirely. Drift shows up in plan and doctor. */
export function managedFile(opts: ManagedFileOptions): Step {
	return {
		id: opts.id,
		title: opts.title,
		sudo: Boolean(opts.sudo),
		async check() {
			const current = await readText(opts.path);
			if (current === undefined) return { ok: false, detail: `${opts.path} missing` };
			if (current !== opts.content) return { ok: false, detail: `${opts.path} differs` };
			return { ok: true };
		},
		async apply() {
			const current = await readText(opts.path);
			const backupPath = `${opts.path}.pre-launchpad`;
			if (opts.sudo) {
				const sh = opts.sudo;
				if (opts.backup && current !== undefined && !(await exists(backupPath))) {
					await runOk(sh, ["sudo", "cp", "-p", opts.path, backupPath]);
				}
				await runOk(sh, ["sudo", "mkdir", "-p", dirname(opts.path)]);
				await runOk(sh, ["sudo", "tee", opts.path], { input: opts.content });
				await runOk(sh, ["sudo", "chmod", (opts.mode ?? 0o644).toString(8), opts.path]);
				return;
			}
			if (opts.backup && current !== undefined && !(await exists(backupPath))) {
				await writeAtomic(backupPath, current);
			}
			await writeAtomic(opts.path, opts.content, opts.mode);
		},
	};
}

const blockStart = (id: string) => `# >>> launchpad:${id} >>>`;
const blockEnd = (id: string) => `# <<< launchpad:${id} <<<`;

/** Insert or replace a marked block, leaving the rest of the file to its owner. */
export function upsertBlock(existing: string, id: string, body: string): string {
	const block = `${blockStart(id)}\n# Managed by Launchpad. Edits inside this block are replaced.\n${body.trimEnd()}\n${blockEnd(id)}\n`;
	const start = existing.indexOf(blockStart(id));
	const end = existing.indexOf(blockEnd(id));
	if (start !== -1 && end > start) {
		const after = existing.slice(end + blockEnd(id).length).replace(/^\n/, "");
		return existing.slice(0, start) + block + after;
	}
	if (!existing) return block;
	return `${existing.trimEnd()}\n\n${block}`;
}

/** A marked block inside a file someone else owns, such as ~/.zshrc. */
export function managedBlock(opts: { id: string; title: string; path: string; blockId: string; body: string }): Step {
	return {
		id: opts.id,
		title: opts.title,
		async check() {
			const current = (await readText(opts.path)) ?? "";
			const wanted = upsertBlock(current, opts.blockId, opts.body);
			return current === wanted ? { ok: true } : { ok: false, detail: `${opts.path} block out of date` };
		},
		async apply() {
			const current = (await readText(opts.path)) ?? "";
			await writeAtomic(opts.path, upsertBlock(current, opts.blockId, opts.body));
		},
	};
}
