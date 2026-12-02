import { join } from "node:path";
import type { Context, Module } from "../core/engine.ts";
import { exists } from "../core/files.ts";
import { interactiveOk, runOk } from "../core/shell.ts";

/** Download a vendor's install script to Launchpad's state directory, then run it. */
async function runInstaller(ctx: Context, url: string, interpreter: "sh" | "bash", env: Record<string, string> = {}) {
	const file = join(ctx.stateDir, "installers", url.replace(/^https:\/\//, "").replace(/[^A-Za-z0-9.]+/g, "_"));
	await runOk(ctx.sh, ["mkdir", "-p", join(ctx.stateDir, "installers")]);
	await runOk(ctx.sh, [
		"curl",
		"--fail",
		"--silent",
		"--show-error",
		"--location",
		"--proto",
		"=https",
		"--output",
		file,
		url,
	]);
	await runOk(ctx.sh, [interpreter, file], { env });
}

export const agents: Module = {
	id: "agents",
	title: "Coding agents",
	enabled: (ctx) => ctx.settings.modules.agents,
	packages: () => ({ casks: ["codex"] }),
	steps(ctx) {
		const claude = join(ctx.home, ".local", "bin", "claude");
		return [
			{
				id: "agents.claude",
				title: "Claude Code installed (native, self-updating)",
				async check() {
					return { ok: await exists(claude) };
				},
				async apply() {
					await runInstaller(ctx, "https://claude.ai/install.sh", "bash");
				},
			},
			{
				id: "agents.claude-auth",
				requires: ["agents.claude"],
				title: "Claude Code signed in",
				interactive: true,
				async check() {
					return {
						ok: (await ctx.sh.run([claude, "auth", "status"])).code === 0,
					};
				},
				async apply() {
					await interactiveOk(ctx.sh, [claude, "auth", "login"]);
				},
			},
			{
				id: "agents.codex-auth",
				requires: ["homebrew.bundle"],
				title: "Codex signed in",
				interactive: true,
				async check() {
					return {
						ok: (await ctx.sh.run(["codex", "login", "status"])).code === 0,
					};
				},
				async apply() {
					// Device auth works over SSH; the browser callback flow does not.
					await interactiveOk(ctx.sh, ["codex", "login", "--device-auth"]);
				},
			},
		];
	},
};

interface T3Status {
	service?: { installed?: boolean };
	connect?: { enabled?: boolean };
	lan?: { enabled?: boolean };
}

/** `t3 v0.1.14-nightly.20261202.5624` → nightly; a plain version is stable. */
export function t3Channel(version: string): "stable" | "nightly" | "preview" {
	if (/-nightly\b/.test(version)) return "nightly";
	if (/-preview\b/.test(version)) return "preview";
	return "stable";
}

export function t3UpArgs(settings: Context["settings"]): string[] {
	return ["up", settings.t3.lan ? "--lan" : "--no-lan", settings.t3.connect ? "--connect" : "--no-connect", "--yes"];
}

export const t3: Module = {
	id: "t3",
	title: "T3 Code",
	enabled: (ctx) => ctx.settings.modules.t3,
	steps(ctx) {
		const bin = join(ctx.home, ".local", "bin", "t3");
		return [
			{
				id: "t3.cli",
				title: `t3 command installed (${ctx.settings.t3.channel})`,
				async check() {
					if (!(await exists(bin))) return { ok: false, detail: "not installed" };
					const version = (await ctx.sh.run([bin, "--version"])).stdout.trim();
					const channel = t3Channel(version);
					return channel === ctx.settings.t3.channel
						? { ok: true, detail: version }
						: { ok: false, detail: `${version} is ${channel}` };
				},
				async apply() {
					const { channel } = ctx.settings.t3;
					if (!(await exists(bin))) {
						await runInstaller(ctx, "https://t3.codes/install.sh", "sh", { T3CODE_CHANNEL: channel });
						return;
					}
					// Switching trains restarts the background service; running agent turns stop.
					await runOk(ctx.sh, [bin, "update", "--channel", channel, "--yes"]);
				},
			},
			{
				id: "t3.service",
				requires: ["t3.cli"],
				title: `Background service on${ctx.settings.t3.lan ? ", reachable on LAN and tailnet" : ""}${ctx.settings.t3.connect ? ", T3 Connect on" : ""}`,
				// T3 Connect signs in to a T3 account in the terminal.
				interactive: ctx.settings.t3.connect,
				async check() {
					const result = await ctx.sh.run([bin, "status", "--json"]);
					let s: T3Status;
					try {
						s = JSON.parse(result.stdout) as T3Status;
					} catch {
						return { ok: false, detail: "t3 status failed" };
					}
					const wrong: string[] = [];
					if (!s.service?.installed) wrong.push("service not installed");
					if (Boolean(s.lan?.enabled) !== ctx.settings.t3.lan) wrong.push(`lan=${Boolean(s.lan?.enabled)}`);
					if (Boolean(s.connect?.enabled) !== ctx.settings.t3.connect)
						wrong.push(`connect=${Boolean(s.connect?.enabled)}`);
					return wrong.length ? { ok: false, detail: wrong.join(", ") } : { ok: true };
				},
				async apply() {
					await interactiveOk(ctx.sh, [bin, ...t3UpArgs(ctx.settings)]);
				},
			},
		];
	},
};
