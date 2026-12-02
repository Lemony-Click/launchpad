import { join } from "node:path";
import type { Context, Module } from "../core/engine.ts";
import { managedFile } from "../core/files.ts";
import { deepMerge } from "../core/profile.ts";
import { runOk } from "../core/shell.ts";

/**
 * A quiet editor: every AI feature, account prompt, telemetry and experiment off.
 * Your profile's [settings.vscode.settings] is merged over this.
 */
export const vscodeDefaults: Record<string, unknown> = {
	"chat.disableAIFeatures": true,
	"chat.agent.enabled": false,
	"chat.commandCenter.enabled": false,
	"inlineChat.askInChat": false,
	"github.copilot.enable": { "*": false },
	"git.addAICoAuthor": "off",
	"telemetry.telemetryLevel": "off",
	"telemetry.feedback.enabled": false,
	"workbench.enableExperiments": false,
	"workbench.settings.enableNaturalLanguageSearch": false,
	"workbench.startupEditor": "none",
	"workbench.tips.enabled": false,
	"workbench.editor.enablePreview": false,
	"extensions.ignoreRecommendations": true,
	"window.commandCenter": false,
	"terminal.integrated.initialHint": false,
	"security.workspace.trust.enabled": false,
	"git.confirmSync": false,
	"diffEditor.ignoreTrimWhitespace": false,
	"typescript.updateImportsOnFileMove.enabled": "always",
};

export function renderVscodeSettings(ctx: Context): string {
	const merged = deepMerge(vscodeDefaults, ctx.settings.vscode.settings) as Record<string, unknown>;
	const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
	return `${JSON.stringify(sorted, null, 4)}\n`;
}

export const vscode: Module = {
	id: "vscode",
	title: "VS Code",
	enabled: (ctx) => ctx.settings.modules.vscode,
	packages: (ctx) => ({
		casks: ["visual-studio-code"],
		vscode: ctx.settings.vscode.extensions,
	}),
	steps(ctx) {
		return [
			managedFile({
				id: "vscode.settings",
				title: "User settings (AI, accounts and telemetry off)",
				path: join(ctx.home, "Library", "Application Support", "Code", "User", "settings.json"),
				content: renderVscodeSettings(ctx),
				backup: true,
			}),
		];
	},
};

const ORB = "/opt/homebrew/bin/orb";

export const orbstack: Module = {
	id: "orbstack",
	title: "OrbStack",
	enabled: (ctx) => ctx.settings.modules.orbstack,
	packages: () => ({ casks: ["orbstack"] }),
	steps(ctx) {
		return [
			{
				id: "orbstack.running",
				requires: ["homebrew.bundle"],
				title: "OrbStack is set up and running",
				manual: "If this keeps failing, open OrbStack once over Screen Sharing and finish its first-run prompts.",
				async check() {
					const result = await ctx.sh.run([ORB, "status"]);
					return {
						ok: result.stdout.trim() === "Running",
						detail: result.stdout.trim() || result.stderr.trim(),
					};
				},
				async apply() {
					await runOk(ctx.sh, [ORB, "start"]);
				},
			},
			{
				id: "orbstack.login",
				requires: ["orbstack.running"],
				title: "OrbStack starts at login",
				async check() {
					const result = await ctx.sh.run([ORB, "config", "get", "app.start_at_login"]);
					return { ok: result.stdout.trim() === "true" };
				},
				async apply() {
					await runOk(ctx.sh, [ORB, "config", "set", "app.start_at_login", "true"]);
				},
			},
		];
	},
};
