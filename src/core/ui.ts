import type { Module, Outcome, Reporter, Step, StepReport } from "./engine.ts";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number) => (text: string) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);

export const c = {
	bold: paint(1),
	dim: paint(2),
	red: paint(31),
	green: paint(32),
	yellow: paint(33),
	magenta: paint(35),
	cyan: paint(36),
};

const symbols: Record<Outcome, string> = {
	ok: c.green("✓"),
	applied: c.cyan("✓"),
	pending: c.yellow("•"),
	manual: c.magenta("!"),
	failed: c.red("✗"),
	skipped: c.dim("–"),
};

const labels: Partial<Record<Outcome, (text: string) => string>> = {
	applied: (t) => c.cyan(`changed${t ? `: ${t}` : ""}`),
	pending: (t) => c.yellow(`will change${t ? `: ${t}` : ""}`),
	manual: (t) => c.magenta(`needs you${t ? `: ${t}` : ""}`),
	failed: (t) => c.red(t || "failed"),
	skipped: (t) => c.dim(t),
};

export function consoleReporter(opts: { verbose: boolean }): Reporter {
	return {
		module(mod: Module) {
			console.log(`\n${c.bold(mod.title)}`);
		},
		starting(step: Step) {
			console.log(`  ${c.dim("→")} ${step.title}${step.interactive ? c.dim(" (interactive)") : ""}`);
		},
		step(report: StepReport) {
			if (report.outcome === "ok" && !opts.verbose) {
				console.log(`  ${symbols.ok} ${c.dim(report.step.title)}`);
				return;
			}
			const label = labels[report.outcome]?.(report.detail ?? "") ?? (report.detail ? c.dim(report.detail) : "");
			console.log(`  ${symbols[report.outcome]} ${report.step.title}${label ? ` ${c.dim("—")} ${label}` : ""}`);
		},
	};
}

/** A closing list of what a person still has to do, with instructions. */
export function printManual(reports: StepReport[]): void {
	const todo = reports.filter(
		(r) => (r.outcome === "manual" || r.outcome === "failed" || r.outcome === "skipped") && r.step.manual,
	);
	if (!todo.length) return;
	console.log(`\n${c.bold("Still to do by hand")}`);
	for (const r of todo) console.log(`  ${c.magenta("!")} ${r.step.title}\n    ${r.step.manual}`);
}

export function summarize(reports: StepReport[]): Record<Outcome, number> {
	const counts: Record<Outcome, number> = {
		ok: 0,
		applied: 0,
		pending: 0,
		manual: 0,
		failed: 0,
		skipped: 0,
	};
	for (const r of reports) counts[r.outcome]++;
	return counts;
}

export function printSummary(reports: StepReport[]): void {
	const n = summarize(reports);
	const parts = [
		`${n.ok} ok`,
		n.applied && c.cyan(`${n.applied} changed`),
		n.pending && c.yellow(`${n.pending} to change`),
		n.manual && c.magenta(`${n.manual} need you`),
		n.skipped && c.dim(`${n.skipped} skipped`),
		n.failed && c.red(`${n.failed} failed`),
	].filter(Boolean);
	console.log(`\n${parts.join(", ")}`);
}
