import type { Context, Module, Step } from "../core/engine.ts";
import { exists } from "../core/files.ts";
import { interactiveOk, runOk } from "../core/shell.ts";
import { BREW } from "./homebrew.ts";

const DAEMON_CLI = "/opt/homebrew/bin/tailscale";
const APP_CLI = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
/** `brew services` labels: Homebrew 7 uses sh.brew.*, earlier versions homebrew.mxcl.*. */
export const DAEMON_LABELS = ["sh.brew.tailscale", "homebrew.mxcl.tailscale"];

interface TailscaleStatus {
	BackendState?: string;
	Self?: { HostName?: string; KeyExpiry?: string; DNSName?: string };
}

async function status(ctx: Context, cli: string): Promise<TailscaleStatus | undefined> {
	const result = await ctx.sh.run([cli, "status", "--json"]);
	if (result.code !== 0 && !result.stdout.trim().startsWith("{")) return undefined;
	try {
		return JSON.parse(result.stdout) as TailscaleStatus;
	} catch {
		return undefined;
	}
}

function signedIn(ctx: Context, cli: string): Step {
	return {
		id: "tailscale.up",
		requires: ["tailscale.daemon"],
		sudo: true,
		title: "Signed in to the tailnet",
		interactive: true,
		async check() {
			const s = await status(ctx, cli);
			return s?.BackendState === "Running"
				? { ok: true, detail: s.Self?.DNSName }
				: { ok: false, detail: s?.BackendState ?? "not running" };
		},
		async apply() {
			// --operator lets this user run `tailscale serve` (T3's Tailscale HTTPS) without sudo.
			await interactiveOk(ctx.sh, ["sudo", cli, "up", `--hostname=${ctx.machine}`, `--operator=${ctx.user}`]);
		},
	};
}

function keyExpiry(ctx: Context, cli: string): Step {
	return {
		id: "tailscale.key-expiry",
		requires: ["tailscale.up"],
		title: "Tailscale key expiry is disabled",
		kind: "health",
		manual: `Tailscale admin console → Machines → ${ctx.machine} → ⋯ → Disable key expiry. Otherwise the node drops off every 180 days.`,
		async check() {
			const s = await status(ctx, cli);
			if (s?.BackendState !== "Running") return { ok: false, detail: "not signed in yet" };
			return s.Self?.KeyExpiry ? { ok: false, detail: `expires ${s.Self.KeyExpiry.slice(0, 10)}` } : { ok: true };
		},
	};
}

export const tailscale: Module = {
	id: "tailscale",
	title: "Tailscale",
	enabled: (ctx) => ctx.settings.tailscale !== "none",
	packages: (ctx) => (ctx.settings.tailscale === "daemon" ? { formulae: ["tailscale"] } : { casks: ["tailscale-app"] }),
	steps(ctx) {
		if (ctx.settings.tailscale === "app") {
			return [
				{
					id: "tailscale.app",
					title: "Tailscale app is running and signed in",
					manual: "Open Tailscale from Applications, allow its system extension and sign in.",
					async check() {
						const s = await status(ctx, APP_CLI);
						return {
							ok: s?.BackendState === "Running",
							detail: s?.BackendState,
						};
					},
				},
				keyExpiry(ctx, APP_CLI),
			];
		}
		return [
			{
				id: "tailscale.no-app",
				title: "The Tailscale app isn't installed (it conflicts with the daemon)",
				manual: "Quit Tailscale, delete /Applications/Tailscale.app, empty the Trash and restart, then apply again.",
				async check() {
					return { ok: !(await exists(APP_CLI)) };
				},
			},
			{
				id: "tailscale.daemon",
				requires: ["tailscale.no-app", "homebrew.bundle"],
				title: "tailscaled runs at boot, before login",
				sudo: true,
				async check() {
					let loaded = false;
					for (const label of DAEMON_LABELS) {
						if ((await ctx.sh.run(["launchctl", "print", `system/${label}`])).code === 0) loaded = true;
					}
					return loaded ? { ok: true } : { ok: false, detail: "daemon not installed" };
				},
				async apply() {
					await runOk(ctx.sh, ["sudo", BREW, "services", "start", "tailscale"]);
				},
			},
			signedIn(ctx, DAEMON_CLI),
			keyExpiry(ctx, DAEMON_CLI),
		];
	},
};
