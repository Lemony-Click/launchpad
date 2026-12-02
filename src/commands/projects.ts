import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { loadContext } from "../core/context.ts";
import type { Context } from "../core/engine.ts";
import { readText } from "../core/files.ts";
import { commitProfile, pullProfile } from "../core/profile-repo.ts";
import { addProject, normalizeRepo, projectPath, removeProject } from "../core/projects.ts";
import { c } from "../core/ui.ts";
import { cloneProject, developerDir, listedProjects } from "../modules/projects.ts";

const usage = `launchpad projects <command>

  list              Projects in your profile and whether each is cloned
  status            Branch, uncommitted changes and unpushed commits for every repo in ~/Developer
  sync              Pull the profile, clone what's missing, report repos not in the list
  add <owner/repo>  Add to the profile (commit and push), then clone
  remove <owner/repo>
                    Remove from the profile. The local clone is never deleted.`;

/** Repositories found at ~/Developer/<owner>/<repo>. */
async function localRepos(ctx: Context): Promise<string[]> {
	const root = developerDir(ctx);
	const found: string[] = [];
	for (const owner of await readdir(root).catch(() => [])) {
		for (const name of await readdir(join(root, owner)).catch(() => [])) {
			if ((await ctx.sh.run(["test", "-e", join(root, owner, name, ".git")])).code === 0)
				found.push(`${owner}/${name}`);
		}
	}
	return found.sort((a, b) => a.localeCompare(b));
}

interface RepoState {
	branch: string;
	dirty: number;
	ahead: number;
	behind: number;
	upstream: boolean;
}

export function parseGitStatus(output: string): RepoState {
	const state: RepoState = {
		branch: "?",
		dirty: 0,
		ahead: 0,
		behind: 0,
		upstream: false,
	};
	for (const line of output.split("\n")) {
		if (line.startsWith("# branch.head ")) state.branch = line.slice(14);
		else if (line.startsWith("# branch.upstream ")) state.upstream = true;
		else if (line.startsWith("# branch.ab ")) {
			const [, a, b] = /\+(\d+) -(\d+)/.exec(line) ?? [];
			state.ahead = Number(a ?? 0);
			state.behind = Number(b ?? 0);
		} else if (line && !line.startsWith("#")) state.dirty++;
	}
	return state;
}

async function repoState(ctx: Context, dir: string): Promise<RepoState | undefined> {
	const result = await ctx.sh.run(["git", "-C", dir, "status", "--porcelain=v2", "--branch"]);
	return result.code === 0 ? parseGitStatus(result.stdout) : undefined;
}

function describe(state: RepoState): string {
	const parts = [state.branch];
	if (state.dirty) parts.push(c.yellow(`${state.dirty} uncommitted`));
	if (!state.upstream) parts.push(c.yellow("no upstream"));
	if (state.ahead) parts.push(c.yellow(`${state.ahead} unpushed`));
	if (state.behind) parts.push(c.dim(`${state.behind} behind`));
	return parts.join(", ");
}

async function edit(ctx: Context, change: (text: string) => string, message: string): Promise<boolean> {
	await pullProfile(ctx.sh, ctx.profileDir);
	const path = join(ctx.profileDir, "projects.txt");
	const before = (await readText(path)) ?? "";
	const after = change(before);
	if (after === before) return false;
	await Bun.write(path, after);
	return commitProfile(ctx.sh, ctx.profileDir, ctx.profile.identity, message, ["projects.txt"]);
}

export async function projectsCommand(args: string[]): Promise<number> {
	const [command, arg] = args;
	if (!command || command === "help" || command === "--help") {
		console.log(usage);
		return command ? 0 : 1;
	}
	const ctx = await loadContext();
	const listed = await listedProjects(ctx);

	switch (command) {
		case "list": {
			for (const repo of listed) {
				const cloned =
					(await ctx.sh.run(["test", "-e", join(projectPath(developerDir(ctx), repo), ".git")])).code === 0;
				console.log(`  ${cloned ? c.green("✓") : c.yellow("•")} ${repo}${cloned ? "" : c.dim(" — not cloned")}`);
			}
			if (!listed.length) console.log("No projects yet. Add one with `launchpad projects add owner/repo`.");
			return 0;
		}
		case "status": {
			const wanted = new Set(listed.map((r) => r.toLowerCase()));
			let attention = 0;
			for (const repo of await localRepos(ctx)) {
				const state = await repoState(ctx, projectPath(developerDir(ctx), repo));
				if (!state) continue;
				const needs = state.dirty || state.ahead || !state.upstream;
				if (needs) attention++;
				const tag = wanted.has(repo.toLowerCase()) ? "" : c.dim(" (not in profile)");
				console.log(`  ${needs ? c.yellow("•") : c.green("✓")} ${repo}${tag} ${c.dim("—")} ${describe(state)}`);
			}
			console.log(attention ? `\n${attention} repo(s) hold work that isn't on GitHub.` : "\nEverything is pushed.");
			return 0;
		}
		case "sync": {
			await pullProfile(ctx.sh, ctx.profileDir);
			const fresh = await listedProjects(ctx);
			for (const repo of fresh) {
				if ((await ctx.sh.run(["test", "-e", join(projectPath(developerDir(ctx), repo), ".git")])).code === 0) continue;
				console.log(`  cloning ${repo}`);
				await cloneProject(ctx, repo);
			}
			const wanted = new Set(fresh.map((r) => r.toLowerCase()));
			const extra = (await localRepos(ctx)).filter((r) => !wanted.has(r.toLowerCase()));
			if (extra.length) {
				console.log(`\nNot in your profile (left alone): ${extra.join(", ")}`);
				console.log("Add them with `launchpad projects add`, or delete the folders yourself once they're pushed.");
			}
			console.log(c.green("\nProjects are in sync."));
			return 0;
		}
		case "add": {
			const repo = arg && normalizeRepo(arg);
			if (!repo) {
				console.error("Give a GitHub repository as owner/repo or its URL.");
				return 1;
			}
			const view = await ctx.sh.run(["gh", "repo", "view", repo, "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
			if (view.code !== 0) {
				console.error(`GitHub can't find ${repo} with your current sign-in.`);
				return 1;
			}
			const canonical = view.stdout.trim();
			const changed = await edit(ctx, (t) => addProject(t, canonical), `Add ${canonical}`);
			console.log(changed ? `Added ${canonical} to your profile.` : `${canonical} is already in your profile.`);
			const dir = projectPath(developerDir(ctx), canonical);
			if ((await ctx.sh.run(["test", "-e", join(dir, ".git")])).code !== 0) await cloneProject(ctx, canonical);
			console.log(`  ${dir}`);
			return 0;
		}
		case "remove": {
			const repo = arg && normalizeRepo(arg);
			if (!repo) {
				console.error("Give a GitHub repository as owner/repo.");
				return 1;
			}
			const changed = await edit(ctx, (t) => removeProject(t, repo), `Remove ${repo}`);
			console.log(changed ? `Removed ${repo} from your profile.` : `${repo} wasn't in your profile.`);
			const dir = projectPath(developerDir(ctx), repo);
			const state = await repoState(ctx, dir);
			if (state) {
				console.log(`The clone at ${dir} is still here: ${describe(state)}.`);
				console.log("Delete it yourself once nothing in it needs keeping.");
			}
			return 0;
		}
		default:
			console.error(`Unknown projects command: ${command}\n\n${usage}`);
			return 1;
	}
}
