import { join } from "node:path";
import type { Context, Module } from "../core/engine.ts";
import { readText } from "../core/files.ts";
import { parseProjects, projectPath } from "../core/projects.ts";
import { runOk } from "../core/shell.ts";

export function developerDir(ctx: Context): string {
	return join(ctx.home, "Developer");
}

export async function listedProjects(ctx: Context): Promise<string[]> {
	const parsed = parseProjects((await readText(join(ctx.profileDir, "projects.txt"))) ?? "");
	if (parsed.errors.length) throw new Error(`projects.txt: ${parsed.errors.join("; ")}`);
	return parsed.repos;
}

export async function missingProjects(ctx: Context): Promise<string[]> {
	const missing: string[] = [];
	for (const repo of await listedProjects(ctx)) {
		const dir = projectPath(developerDir(ctx), repo);
		if ((await ctx.sh.run(["test", "-e", join(dir, ".git")])).code !== 0) missing.push(repo);
	}
	return missing;
}

export async function cloneProject(ctx: Context, repo: string): Promise<void> {
	const dir = projectPath(developerDir(ctx), repo);
	await runOk(ctx.sh, ["mkdir", "-p", join(dir, "..")]);
	await runOk(ctx.sh, ["gh", "repo", "clone", repo, dir]);
}

export const projects: Module = {
	id: "projects",
	title: "Projects in ~/Developer",
	enabled: (ctx) => ctx.settings.modules.projects,
	steps(ctx) {
		return [
			{
				id: "projects.cloned",
				requires: ["git.gh-auth"],
				title: "Every listed project is cloned",
				async check() {
					const missing = await missingProjects(ctx);
					return missing.length
						? {
								ok: false,
								detail: `${missing.length} to clone: ${missing.join(", ")}`,
							}
						: { ok: true };
				},
				async apply() {
					for (const repo of await missingProjects(ctx)) await cloneProject(ctx, repo);
				},
			},
		];
	},
};
