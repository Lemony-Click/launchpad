export interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}

export interface RunOptions {
	cwd?: string;
	env?: Record<string, string | undefined>;
	input?: string;
}

/** Everything that touches the outside world goes through this, so tests can replace it. */
export interface Shell {
	/** Run a command and capture its output. Never throws for a non-zero exit. */
	run(cmd: string[], opts?: RunOptions): Promise<RunResult>;
	/** Run a command attached to the terminal (prompts, progress). Returns the exit code. */
	interactive(cmd: string[], opts?: RunOptions): Promise<number>;
}

export class CommandError extends Error {
	constructor(
		readonly cmd: string[],
		readonly result: RunResult,
	) {
		const detail = (result.stderr || result.stdout).trim().split("\n").slice(-5).join("\n");
		super(`\`${cmd.join(" ")}\` exited ${result.code}${detail ? `:\n${detail}` : ""}`);
	}
}

function mergedEnv(env?: RunOptions["env"]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries({ ...process.env, ...env })) {
		if (v !== undefined) out[k] = v;
	}
	return out;
}

export const systemShell: Shell = {
	async run(cmd, opts = {}) {
		try {
			const proc = Bun.spawn(cmd, {
				cwd: opts.cwd,
				env: mergedEnv(opts.env),
				stdin: opts.input === undefined ? "ignore" : new TextEncoder().encode(opts.input),
				stdout: "pipe",
				stderr: "pipe",
			});
			const [stdout, stderr, code] = await Promise.all([
				new Response(proc.stdout).text(),
				new Response(proc.stderr).text(),
				proc.exited,
			]);
			return { code, stdout, stderr };
		} catch (error) {
			// A missing executable is an ordinary failed check, not a crash.
			return { code: 127, stdout: "", stderr: String(error) };
		}
	},
	async interactive(cmd, opts = {}) {
		try {
			const proc = Bun.spawn(cmd, {
				cwd: opts.cwd,
				env: mergedEnv(opts.env),
				stdin: "inherit",
				stdout: "inherit",
				stderr: "inherit",
			});
			return await proc.exited;
		} catch {
			return 127;
		}
	},
};

/** Run and return trimmed stdout, throwing CommandError on failure. */
export async function runOk(sh: Shell, cmd: string[], opts?: RunOptions): Promise<string> {
	const result = await sh.run(cmd, opts);
	if (result.code !== 0) throw new CommandError(cmd, result);
	return result.stdout.trim();
}

/** Run attached to the terminal, throwing on failure. */
export async function interactiveOk(sh: Shell, cmd: string[], opts?: RunOptions): Promise<void> {
	const code = await sh.interactive(cmd, opts);
	if (code !== 0) throw new CommandError(cmd, { code, stdout: "", stderr: "" });
}

export async function succeeds(sh: Shell, cmd: string[], opts?: RunOptions): Promise<boolean> {
	return (await sh.run(cmd, opts)).code === 0;
}

/**
 * Launchpad must find Homebrew and user-installed tools even when started from an SSH
 * command or launchd, where no login profile has set PATH.
 */
export function withToolPath(path: string | undefined, home: string): string {
	const wanted = [`${home}/.local/bin`, "/opt/homebrew/bin", "/opt/homebrew/sbin"];
	const current = (path ?? "/usr/bin:/bin:/usr/sbin:/sbin").split(":").filter(Boolean);
	return [...wanted.filter((dir) => !current.includes(dir)), ...current].join(":");
}
