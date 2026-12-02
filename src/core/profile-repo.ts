import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { exists } from "./files.ts";
import { parseProfile } from "./profile.ts";
import { runOk, type Shell } from "./shell.ts";

/** Git operations on the private profile repository. Edits are committed and pushed right away. */

export async function pullProfile(sh: Shell, dir: string): Promise<void> {
	await runOk(sh, ["git", "-C", dir, "pull", "--ff-only", "--quiet"]);
}

export interface GitIdentity {
	name: string;
	email: string;
}

/**
 * Commit with the profile's identity, because a fresh Mac has no global git identity until
 * `apply` writes one. Sign only once the machine's signing key exists.
 */
export async function commitArgs(identity: GitIdentity): Promise<string[]> {
	const key = join(process.env.HOME ?? "", ".ssh", "id_ed25519");
	const signing = (await exists(key)) ? [] : ["-c", "commit.gpgsign=false"];
	return ["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`, ...signing];
}

export async function commitProfile(
	sh: Shell,
	dir: string,
	identity: GitIdentity,
	message: string,
	files: string[],
): Promise<boolean> {
	await runOk(sh, ["git", "-C", dir, "add", "--", ...files]);
	const staged = await sh.run(["git", "-C", dir, "diff", "--cached", "--quiet"]);
	const changed = staged.code !== 0;
	if (changed) {
		await runOk(sh, ["git", "-C", dir, ...(await commitArgs(identity)), "commit", "--quiet", "-m", message]);
	}
	// Also pushes a commit left behind by an earlier failed push.
	const ahead = await sh.run(["git", "-C", dir, "rev-list", "--count", "@{upstream}..HEAD"]);
	if (ahead.code !== 0 || ahead.stdout.trim() !== "0") await runOk(sh, ["git", "-C", dir, "push", "--quiet"]);
	return changed;
}

export async function cloneProfile(sh: Shell, repo: string, dir: string): Promise<void> {
	await runOk(sh, ["gh", "repo", "clone", repo, dir, "--", "--quiet"]);
}

/** A new profile from the example: your identity, no sample machines. Throws if it wouldn't validate. */
export function renderNewProfile(example: string, identity: GitIdentity & { github: string }, prefix: string): string {
	const toml = example
		.replace(/^name = .*$/m, `name = ${JSON.stringify(identity.name)}`)
		.replace(/^email = .*$/m, `email = ${JSON.stringify(identity.email)}`)
		.replace(/^github = .*$/m, `github = ${JSON.stringify(identity.github)}`)
		.replace(/^prefix = .*$/m, `prefix = ${JSON.stringify(prefix)}`)
		// The example's sample machine is for reading, not for a real profile.
		.replace(/\n\[machines\.[^\]]+\][\s\S]*?(?=\n\[|$)/g, "\n");
	const text = `${toml.trimEnd()}\n`;
	parseProfile(text);
	return text;
}

/** Write and commit a new profile locally. Publishing is a separate step so it can be retried. */
export async function initProfile(
	sh: Shell,
	opts: { dir: string; root: string; identity: GitIdentity & { github: string }; prefix: string },
): Promise<void> {
	const example = await readFile(join(opts.root, "profile.example", "profile.toml"), "utf8");
	const toml = renderNewProfile(example, opts.identity, opts.prefix);
	const readme = await readFile(join(opts.root, "profile.example", "README.md"), "utf8");
	await runOk(sh, ["mkdir", "-p", opts.dir]);
	await Bun.write(join(opts.dir, "profile.toml"), toml);
	await Bun.write(
		join(opts.dir, "projects.txt"),
		"# One GitHub owner/repo per line. Cloned to ~/Developer/<owner>/<repo>.\n",
	);
	await Bun.write(join(opts.dir, "README.md"), readme);
	await runOk(sh, ["git", "-C", opts.dir, "init", "--quiet", "--initial-branch=main"]);
	await runOk(sh, ["git", "-C", opts.dir, "add", "-A"]);
	await runOk(sh, [
		"git",
		"-C",
		opts.dir,
		...(await commitArgs(opts.identity)),
		"commit",
		"--quiet",
		"-m",
		"Start Launchpad profile",
	]);
}

export async function hasOrigin(sh: Shell, dir: string): Promise<boolean> {
	return (await sh.run(["git", "-C", dir, "remote", "get-url", "origin"])).code === 0;
}

/** Push a local profile to GitHub: create the private repository, or attach to an empty existing one. */
export async function publishProfile(sh: Shell, repo: string, dir: string): Promise<void> {
	if ((await sh.run(["gh", "repo", "view", repo, "--json", "name"])).code === 0) {
		await runOk(sh, ["git", "-C", dir, "remote", "add", "origin", `https://github.com/${repo}.git`]);
		await runOk(sh, ["git", "-C", dir, "push", "--quiet", "--set-upstream", "origin", "main"]);
		return;
	}
	await runOk(sh, [
		"gh",
		"repo",
		"create",
		repo,
		"--private",
		"--description",
		"Private Launchpad profile: machines and projects",
		"--source",
		dir,
		"--remote",
		"origin",
		"--push",
	]);
}

export async function isGitRepo(dir: string): Promise<boolean> {
	return exists(join(dir, ".git"));
}

export interface NewMachine {
	role: "headless" | "workstation";
	/** Only modules that differ from the profile's shared settings. */
	modules?: Record<string, boolean>;
	/** For headless machines: how `launchpad unlock` reaches the pre-boot screen. */
	network?: { lan_address?: string; jump?: string };
}

/** Append a machine section to profile.toml text. Comments and layout elsewhere stay untouched. */
export function appendMachine(toml: string, name: string, machine: NewMachine): string {
	const lines = [`[machines.${name}]`, `role = ${JSON.stringify(machine.role)}`];
	const network = Object.entries(machine.network ?? {}).filter(([, v]) => v);
	if (network.length) {
		lines.push(`network = { ${network.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ")} }`);
	} else if (machine.role === "headless") {
		lines.push(
			"# lan_address lets `launchpad unlock` reach the pre-boot FileVault screen.",
			'# network = { lan_address = "192.168.1.20", jump = "user@jump-host" }',
		);
	}
	const modules = Object.entries(machine.modules ?? {});
	if (modules.length) {
		lines.push("", `[machines.${name}.modules]`, ...modules.map(([k, v]) => `${k} = ${v}`));
	}
	return `${toml.trimEnd()}\n\n${lines.join("\n")}\n`;
}
