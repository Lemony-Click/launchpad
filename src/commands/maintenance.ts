import { userInfo } from "node:os";
import { join } from "node:path";
import * as p from "@clack/prompts";
import { loadContext, loadProfile, root } from "../core/context.ts";
import { exists } from "../core/files.ts";
import { resolveSettings, type Settings } from "../core/profile.ts";
import { systemShell as sh } from "../core/shell.ts";
import { c } from "../core/ui.ts";
import { BREW } from "../modules/homebrew.ts";

interface Task {
	title: string;
	cmd: string[];
	when?: () => Promise<boolean>;
	cwd?: string;
}

/** Bring everything current. Each task is independent: one failure doesn't stop the rest. */
export async function updateCommand(): Promise<number> {
	const ctx = await loadContext();
	const local = (name: string) => join(ctx.home, ".local", "bin", name);
	const tasks: Task[] = [
		{
			title: "Launchpad",
			cmd: ["git", "-C", root, "pull", "--ff-only", "--quiet"],
		},
		{
			title: "Launchpad dependencies",
			cmd: ["bun", "install", "--frozen-lockfile", "--silent"],
			cwd: root,
		},
		{ title: "Profile", cmd: ["git", "-C", ctx.profileDir, "pull", "--ff-only", "--quiet"] },
		{ title: "Homebrew", cmd: [BREW, "update", "--quiet"] },
		{ title: "Homebrew packages", cmd: [BREW, "upgrade", "--quiet"] },
		{
			title: "Homebrew cleanup",
			cmd: [BREW, "cleanup", "--prune=30", "--quiet"],
		},
		{
			title: "mise runtimes",
			cmd: ["/opt/homebrew/bin/mise", "upgrade", "--yes"],
			cwd: ctx.home,
		},
		{
			title: "Rust",
			cmd: ["/opt/homebrew/opt/rustup/bin/rustup", "update"],
			when: async () => ctx.settings.modules.rust,
		},
		{
			title: "Claude Code",
			cmd: [local("claude"), "update"],
			when: () => exists(local("claude")),
		},
		{
			title: "T3 Code",
			cmd: [local("t3"), "update", "--yes"],
			when: () => exists(local("t3")),
		},
	];
	let failed = 0;
	for (const task of tasks) {
		if (task.when && !(await task.when())) continue;
		process.stdout.write(`  ${task.title}… `);
		const result = await sh.run(task.cmd, {
			cwd: task.cwd,
			env: { HOMEBREW_NO_ENV_HINTS: "1" },
		});
		if (result.code === 0) console.log(c.green("ok"));
		else {
			failed++;
			console.log(c.red(`failed\n${(result.stderr || result.stdout).trim().split("\n").slice(-4).join("\n")}`));
		}
	}
	const updates = await sh.run(["softwareupdate", "--list"]);
	const pending = updates.stdout.split("\n").filter((l) => l.trim().startsWith("* Label:"));
	if (pending.length) {
		console.log(`\nmacOS updates available (install when convenient, then \`launchpad reboot\`):`);
		for (const line of pending) console.log(`  ${line.trim().replace("* Label: ", "")}`);
	}
	console.log(failed ? c.red(`\n${failed} update(s) failed.`) : c.green("\nEverything is up to date."));
	console.log(c.dim("Run `launchpad apply` if Launchpad itself changed."));
	return failed ? 1 : 0;
}

/**
 * Restart so the Mac comes back on its own: FileVault's authenticated restart unlocks the disk
 * once, so no one has to type the password at the pre-boot screen.
 */
export async function rebootCommand(flags: { yes: boolean }): Promise<number> {
	const filevault = (await sh.run(["fdesetup", "status"])).stdout.includes("FileVault is On");
	const supported = (await sh.run(["fdesetup", "supportsauthrestart"])).stdout.trim() === "true";
	if (filevault && !supported) {
		console.error("FileVault is on but this Mac doesn't support authenticated restart; it would wait for an unlock.");
		return 1;
	}
	if (!flags.yes) {
		const ok = await p.confirm({
			message: `Restart now? Running agents, T3 threads and SSH sessions stop.${filevault ? " The disk unlocks automatically once." : ""}`,
		});
		if (p.isCancel(ok) || !ok) return 1;
	}
	const cmd = filevault ? ["sudo", "fdesetup", "authrestart"] : ["sudo", "shutdown", "-r", "now"];
	return sh.interactive(cmd);
}

export interface UnlockTarget {
	host?: string;
	jump?: string;
	user?: string;
}

/** Profile values for the machine, overridden by flags. */
export function unlockTarget(settings: Settings | undefined, flags: UnlockTarget, fallbackUser: string): UnlockTarget {
	return {
		host: flags.host ?? settings?.network.lan_address,
		jump: flags.jump ?? settings?.network.jump,
		user: flags.user ?? settings?.network.user ?? fallbackUser,
	};
}

/**
 * Run from another computer after an unplanned restart: SSH to the Mac's pre-boot FileVault
 * screen on the LAN (through a jump host when away) and type the account password.
 * Needs only the profile repository (or flags), not a set-up machine.
 */
export async function unlockCommand(name: string | undefined, flags: UnlockTarget): Promise<number> {
	let settings: Settings | undefined;
	if (name) {
		const profile = await loadProfile().catch(() => undefined);
		if (profile && !profile.machines[name]) {
			console.error(`${name} isn't in your profile.`);
			return 1;
		}
		if (profile) settings = resolveSettings(profile, name);
	}
	const target = unlockTarget(settings, flags, userInfo().username);
	if (!target.host) {
		console.error(
			"Usage: launchpad unlock <machine> [--host <lan-address>] [--jump <user@host>] [--user <name>]\n\n" +
				"Set network.lan_address (and network.jump for use away from home) under the machine in your profile, or pass flags.",
		);
		return 1;
	}
	const dest = `${target.user}@${target.host}`;
	const ssh = ["ssh", "-o", "ConnectTimeout=10", ...(target.jump ? ["-J", target.jump] : [])];
	console.log(
		`Connecting to ${dest}${target.jump ? ` through ${target.jump}` : ""}. Enter the account password at the prompt.`,
	);
	console.log(c.dim("The connection drops briefly while the disk mounts; that's expected."));
	await sh.interactive([...ssh, dest]);
	console.log("Waiting for the Mac to finish starting…");
	for (let i = 0; i < 30; i++) {
		if ((await sh.run([...ssh, "-o", "BatchMode=yes", dest, "true"])).code === 0) {
			console.log(c.green(`${name ?? target.host} is up: SSH works, and Tailscale and T3 follow within a minute.`));
			return 0;
		}
		await Bun.sleep(5000);
	}
	console.error("It hasn't come back within 2.5 minutes. Try Screen Sharing, or run unlock again.");
	return 1;
}
