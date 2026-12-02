import { loadContext } from "../core/context.ts";
import { type Context, runModules, type StepReport } from "../core/engine.ts";
import { consoleReporter, printManual, printSummary, summarize } from "../core/ui.ts";
import { modules } from "../modules/index.ts";

export interface ConvergeFlags {
	only?: string[];
	verbose: boolean;
}

/** Ask for sudo once up front and keep the ticket fresh, so long applies don't stall on a prompt. */
async function holdSudo(ctx: Context): Promise<() => void> {
	console.log("Some steps need administrator rights.");
	if ((await ctx.sh.interactive(["sudo", "-v"])) !== 0) throw new Error("sudo is required to apply these steps");
	const timer = setInterval(() => void ctx.sh.run(["sudo", "-n", "-v"]), 60_000);
	return () => clearInterval(timer);
}

export async function converge(mode: "plan" | "apply" | "doctor", flags: ConvergeFlags): Promise<number> {
	const ctx = await loadContext();
	const interactive = Boolean(process.stdin.isTTY);
	console.log(
		`${mode === "apply" ? "Applying" : mode === "plan" ? "Planning" : "Checking"} ${ctx.machine} (${ctx.settings.role})`,
	);

	let release = () => {};
	let sudo = true;
	let reports: StepReport[];
	try {
		if (mode === "apply") {
			// Check first; only ask for sudo when a pending step needs it.
			const dry = await runModules(modules, ctx, { apply: false, interactive, only: flags.only }, silentReporter);
			if (dry.some((r) => r.outcome === "pending" && r.step.sudo)) {
				if (interactive) release = await holdSudo(ctx);
				else sudo = (await ctx.sh.run(["sudo", "-n", "true"])).code === 0;
			}
		}
		reports = await runModules(
			modules,
			ctx,
			{ apply: mode === "apply", interactive, only: flags.only, sudo },
			consoleReporter({ verbose: flags.verbose }),
		);
	} finally {
		release();
	}

	printManual(reports);
	printSummary(reports);
	const n = summarize(reports);
	if (mode === "plan") {
		if (n.pending) console.log("Run `launchpad apply` to make these changes.");
		return 0;
	}
	// Health checks (key expiry, disk space) are reported but don't fail an apply.
	if (mode === "apply") return reports.some((r) => r.outcome === "failed" && r.step.kind !== "health") ? 1 : 0;
	return n.failed || n.manual || n.pending ? 1 : 0;
}

const silentReporter = { module() {}, step() {}, starting() {} };
