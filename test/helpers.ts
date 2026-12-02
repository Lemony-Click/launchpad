import type { Context, Reporter } from "../src/core/engine.ts";
import { parseProfile, resolveSettings } from "../src/core/profile.ts";
import type { RunResult, Shell } from "../src/core/shell.ts";

export const silent: Reporter = { module() {}, step() {}, starting() {} };

/** A shell that records commands and answers from a table instead of touching the machine. */
export function fakeShell(answers: Record<string, Partial<RunResult>> = {}): Shell & { calls: string[][] } {
	const calls: string[][] = [];
	return {
		calls,
		async run(cmd) {
			calls.push(cmd);
			const answer = answers[cmd.join(" ")] ?? {};
			return { code: answer.code ?? 0, stdout: answer.stdout ?? "", stderr: answer.stderr ?? "" };
		},
		async interactive(cmd) {
			calls.push(cmd);
			return answers[cmd.join(" ")]?.code ?? 0;
		},
	};
}

export function fakeContext(profileToml?: string, machine = "mac-01"): Context {
	const profile = parseProfile(
		profileToml ??
			`[identity]\nname = "Ada"\nemail = "ada@example.com"\ngithub = "ada"\n[machines.mac-01]\nrole = "headless"\n`,
	);
	return {
		sh: fakeShell(),
		home: "/Users/ada",
		machine,
		profile,
		settings: resolveSettings(profile, machine),
		profileDir: "/tmp/profile",
		root: "/tmp/launchpad",
		stateDir: "/tmp/state",
		user: "ada",
	};
}
