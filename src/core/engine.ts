import type { Profile, Settings } from "./profile.ts";
import type { Shell } from "./shell.ts";

export interface CheckResult {
	ok: boolean;
	/** Short reason, shown next to the step. */
	detail?: string;
}

export interface Step {
	/** Stable id, `module.step`. */
	id: string;
	title: string;
	/** Is the machine already in the desired state? Read-only, must not throw. */
	check(): Promise<CheckResult>;
	/** Make the change. Omitted for steps only a person can do (sign-ins, privacy grants). */
	apply?(): Promise<void>;
	/** What a person has to do when there is no `apply`, or when it needs them anyway. */
	manual?: string;
	/** `apply` asks for sudo. */
	sudo?: boolean;
	/** `apply` needs a person at the terminal (browser sign-in, Apple ID, 2FA). */
	interactive?: boolean;
	/** Health checks only report; `apply` never runs them. */
	kind?: "change" | "health";
	/** Step ids that must be ok (or just applied) first; otherwise this step is skipped. */
	requires?: string[];
}

export interface BrewEntries {
	taps?: string[];
	formulae?: string[];
	casks?: string[];
	vscode?: string[];
}

export interface Context {
	sh: Shell;
	home: string;
	machine: string;
	profile: Profile;
	settings: Settings;
	profileDir: string;
	/** Launchpad's own checkout, for templates. */
	root: string;
	/** Where Launchpad keeps generated files (Brewfile) and state. */
	stateDir: string;
	user: string;
}

export interface Module {
	id: string;
	title: string;
	enabled(ctx: Context): boolean;
	/** Homebrew packages this module needs; the homebrew module installs them all at once. */
	packages?(ctx: Context): BrewEntries;
	steps(ctx: Context): Step[];
}

export type Outcome = "ok" | "pending" | "manual" | "applied" | "failed" | "skipped";

export interface StepReport {
	module: string;
	step: Step;
	outcome: Outcome;
	detail?: string;
}

export interface Reporter {
	module(module: Module): void;
	step(report: StepReport): void;
	/** Called before an interactive or long apply so the user knows what is happening. */
	starting(step: Step): void;
}

async function safeCheck(step: Step): Promise<CheckResult> {
	try {
		return await step.check();
	} catch (error) {
		return {
			ok: false,
			detail: error instanceof Error ? error.message : String(error),
		};
	}
}

export interface RunOptions {
	apply: boolean;
	/** Allow steps that need a person at the terminal. */
	interactive: boolean;
	/** Only these step or module ids. */
	only?: string[];
	/** sudo can be used without a prompt. Steps marked `sudo` are skipped otherwise. Defaults to true. */
	sudo?: boolean;
}

function selected(moduleId: string, step: Step, only?: string[]): boolean {
	if (!only?.length) return true;
	return only.some((id) => id === moduleId || id === step.id);
}

/**
 * Check every step in order and, when applying, fix the ones that are not ok.
 * Steps run sequentially because later steps depend on earlier ones (packages before config).
 */
export async function runModules(
	modules: Module[],
	ctx: Context,
	options: RunOptions,
	reporter: Reporter,
): Promise<StepReport[]> {
	const reports: StepReport[] = [];
	for (const mod of modules) {
		if (!mod.enabled(ctx)) continue;
		const steps = mod.steps(ctx).filter((step) => selected(mod.id, step, options.only));
		if (!steps.length) continue;
		reporter.module(mod);
		for (const step of steps) {
			const blocker = step.requires?.find((id) => {
				const done = reports.find((r) => r.step.id === id);
				// A required step that isn't in this run (filtered by --only) is assumed fine.
				return done !== undefined && done.outcome !== "ok" && done.outcome !== "applied";
			});
			const report = await runStep(mod, step, options, reporter, blocker);
			reports.push(report);
			reporter.step(report);
		}
	}
	return reports;
}

async function runStep(
	mod: Module,
	step: Step,
	options: RunOptions,
	reporter: Reporter,
	blocker?: string,
): Promise<StepReport> {
	const base = { module: mod.id, step };
	const before = await safeCheck(step);
	if (before.ok) return { ...base, outcome: "ok", detail: before.detail };
	if (blocker) {
		const detail = `waits for ${blocker}`;
		return { ...base, outcome: options.apply ? "skipped" : step.apply ? "pending" : "manual", detail };
	}
	if (step.kind === "health") return { ...base, outcome: "failed", detail: before.detail };
	if (!step.apply) return { ...base, outcome: "manual", detail: before.detail };
	if (!options.apply) return { ...base, outcome: "pending", detail: before.detail };
	if (step.sudo && options.sudo === false) {
		return { ...base, outcome: "skipped", detail: "needs sudo; run `launchpad apply` in a terminal" };
	}
	if (step.interactive && !options.interactive) {
		return {
			...base,
			outcome: "skipped",
			detail: "needs a terminal; run `launchpad apply` interactively",
		};
	}
	try {
		reporter.starting(step);
		await step.apply();
	} catch (error) {
		return {
			...base,
			outcome: "failed",
			detail: error instanceof Error ? error.message : String(error),
		};
	}
	const after = await safeCheck(step);
	if (after.ok) return { ...base, outcome: "applied", detail: after.detail };
	return {
		...base,
		outcome: "failed",
		detail: after.detail ?? "still not in the desired state after applying",
	};
}

export function collectPackages(modules: Module[], ctx: Context): Required<BrewEntries> {
	const out: Required<BrewEntries> = {
		taps: [],
		formulae: [],
		casks: [],
		vscode: [],
	};
	for (const mod of modules) {
		if (!mod.enabled(ctx) || !mod.packages) continue;
		const entries = mod.packages(ctx);
		out.taps.push(...(entries.taps ?? []));
		out.formulae.push(...(entries.formulae ?? []));
		out.casks.push(...(entries.casks ?? []));
		out.vscode.push(...(entries.vscode ?? []));
	}
	const unique = (list: string[]) => [...new Set(list)];
	return {
		taps: unique(out.taps),
		formulae: unique(out.formulae),
		casks: unique(out.casks),
		vscode: unique(out.vscode),
	};
}
