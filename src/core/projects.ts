/**
 * `projects.txt` in the profile repository: one GitHub `owner/repo` per line.
 * `#` starts a comment. Order and comments are preserved when Launchpad edits it.
 */

const repoPattern = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export interface ProjectList {
	repos: string[];
	errors: string[];
}

export function normalizeRepo(input: string): string | undefined {
	let value = input.trim();
	value = value.replace(/^git@github\.com:/, "").replace(/^https:\/\/github\.com\//, "");
	value = value.replace(/\.git$/, "").replace(/\/$/, "");
	return repoPattern.test(value) ? value : undefined;
}

export function parseProjects(text: string): ProjectList {
	const repos: string[] = [];
	const errors: string[] = [];
	const seen = new Set<string>();
	text.split("\n").forEach((line, index) => {
		const content = line.replace(/#.*/, "").trim();
		if (!content) return;
		const repo = normalizeRepo(content);
		if (!repo) {
			errors.push(`line ${index + 1}: "${content}" is not owner/repo`);
			return;
		}
		const key = repo.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		repos.push(repo);
	});
	return { repos, errors };
}

export function addProject(text: string, repo: string): string {
	if (parseProjects(text).repos.some((r) => r.toLowerCase() === repo.toLowerCase())) return text;
	const base = text.length && !text.endsWith("\n") ? `${text}\n` : text;
	return `${base}${repo}\n`;
}

export function removeProject(text: string, repo: string): string {
	return text
		.split("\n")
		.filter((line) => normalizeRepo(line.replace(/#.*/, "").trim())?.toLowerCase() !== repo.toLowerCase())
		.join("\n");
}

/** Projects live at ~/Developer/<owner>/<repo>, so names from different owners never collide. */
export function projectPath(developerDir: string, repo: string): string {
	return `${developerDir}/${repo}`;
}
