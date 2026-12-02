import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Module, Step } from "../core/engine.ts";
import { managedFile } from "../core/files.ts";
import { runOk } from "../core/shell.ts";

/** Desired `pmset` values for an always-on machine. */
export const headlessPower: Record<string, string> = {
	sleep: "0",
	disksleep: "0",
	womp: "1",
	autorestart: "1",
	powernap: "0",
	tcpkeepalive: "1",
};

export function parsePmset(output: string): Record<string, string> {
	const values: Record<string, string> = {};
	for (const line of output.split("\n")) {
		const match = /^\s*([A-Za-z][A-Za-z ]*?)\s+(-?\d+)\b/.exec(line);
		if (match?.[1] && match[2] !== undefined) values[match[1].trim()] = match[2];
	}
	return values;
}

/**
 * Download and install security responses, but never install macOS updates unattended:
 * an unplanned restart leaves a FileVault Mac waiting for an unlock.
 */
export const updatePolicy: Record<string, boolean> = {
	AutomaticCheckEnabled: true,
	AutomaticDownload: true,
	CriticalUpdateInstall: true,
	ConfigDataInstall: true,
	AutomaticallyInstallMacOSUpdates: false,
};

const UPDATE_DOMAIN = "/Library/Preferences/com.apple.SoftwareUpdate";

// sshd uses the first value it reads; 010 sorts before macOS's 100-macos.conf.
export const sshdDropIn = `# Managed by Launchpad: key-only SSH.
# FileVault's pre-boot SSH unlock is separate and still asks for the account password.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
`;
export const SSHD_DROP_IN = "/etc/ssh/sshd_config.d/010-launchpad.conf";

function defaultsStep(
	ctx: Context,
	opts: {
		id: string;
		title: string;
		domain: string;
		key: string;
		type: "-bool" | "-int";
		value: string;
		currentHost?: boolean;
	},
): Step {
	const host = opts.currentHost ? ["-currentHost"] : [];
	return {
		id: opts.id,
		title: opts.title,
		async check() {
			const result = await ctx.sh.run(["defaults", ...host, "read", opts.domain, opts.key]);
			const want = opts.type === "-bool" ? (opts.value === "true" ? "1" : "0") : opts.value;
			return { ok: result.code === 0 && result.stdout.trim() === want };
		},
		async apply() {
			await runOk(ctx.sh, ["defaults", ...host, "write", opts.domain, opts.key, opts.type, opts.value]);
		},
	};
}

function serviceLoaded(ctx: Context, label: string): Promise<boolean> {
	return ctx.sh.run(["launchctl", "print", `system/${label}`]).then((r) => r.code === 0);
}

/**
 * Why key login might not work, or undefined when it will: sshd's StrictModes ignores keys
 * when the home folder, ~/.ssh or authorized_keys is writable by others.
 */
export async function sshKeyProblem(ctx: Context): Promise<string | undefined> {
	const sshDir = join(ctx.home, ".ssh");
	const authorized = join(sshDir, "authorized_keys");
	const listed = await ctx.sh.run(["ssh-keygen", "-l", "-f", authorized]);
	if (listed.code !== 0 || !listed.stdout.trim()) {
		return "~/.ssh/authorized_keys has no usable key. From your laptop: ssh-copy-id <user>@<this mac>.";
	}
	for (const path of [ctx.home, sshDir, authorized]) {
		const info = await stat(path).catch(() => undefined);
		if (!info) return `${path} is missing.`;
		if (info.mode & 0o022) return `${path} is writable by other users, so sshd would ignore your keys (chmod go-w).`;
		if (info.uid !== process.getuid?.()) return `${path} isn't owned by you, so sshd would ignore your keys.`;
	}
	return undefined;
}

function sshKeyOnly(ctx: Context): Step {
	const file = managedFile({
		id: "macos.sshd",
		title: "SSH accepts keys only",
		path: SSHD_DROP_IN,
		content: sshdDropIn,
		sudo: ctx.sh,
	});
	return {
		...file,
		async apply() {
			// Never lock ourselves out: require a key sshd will actually accept before turning passwords off.
			const problem = await sshKeyProblem(ctx);
			if (problem) throw new Error(`${problem} Passwords stay on until that's fixed.`);
			await file.apply?.();
			const test = await ctx.sh.run(["sudo", "sshd", "-t"]);
			if (test.code !== 0) {
				await ctx.sh.run(["sudo", "rm", "-f", SSHD_DROP_IN]);
				throw new Error(`sshd rejected the configuration, so it was removed: ${test.stderr.trim()}`);
			}
		},
	};
}

export const macos: Module = {
	id: "macos",
	title: "macOS settings",
	enabled: () => true,
	steps(ctx) {
		const headless = ctx.settings.role === "headless";
		const steps: Step[] = [
			{
				id: "macos.hostname",
				title: `Computer name is ${ctx.machine}`,
				sudo: true,
				async check() {
					const names = await Promise.all(
						["ComputerName", "HostName", "LocalHostName"].map(async (k) =>
							(await ctx.sh.run(["scutil", "--get", k])).stdout.trim(),
						),
					);
					return names.every((n) => n === ctx.machine)
						? { ok: true }
						: { ok: false, detail: names.join(" / ") || "unset" };
				},
				async apply() {
					for (const key of ["ComputerName", "HostName", "LocalHostName"]) {
						await runOk(ctx.sh, ["sudo", "scutil", "--set", key, ctx.machine]);
					}
				},
			},
			defaultsStep(ctx, {
				id: "macos.extensions",
				title: "Finder shows file extensions",
				domain: "NSGlobalDomain",
				key: "AppleShowAllExtensions",
				type: "-bool",
				value: "true",
			}),
			defaultsStep(ctx, {
				id: "macos.network-ds-store",
				title: "No .DS_Store files on network volumes",
				domain: "com.apple.desktopservices",
				key: "DSDontWriteNetworkStores",
				type: "-bool",
				value: "true",
			}),
			{
				id: "macos.software-update",
				title: "Updates download automatically; macOS installs only when you choose",
				sudo: true,
				async check() {
					const wrong: string[] = [];
					for (const [key, value] of Object.entries(updatePolicy)) {
						const result = await ctx.sh.run(["defaults", "read", UPDATE_DOMAIN, key]);
						if (result.stdout.trim() !== (value ? "1" : "0")) wrong.push(key);
					}
					return wrong.length ? { ok: false, detail: wrong.join(", ") } : { ok: true };
				},
				async apply() {
					for (const [key, value] of Object.entries(updatePolicy)) {
						await runOk(ctx.sh, ["sudo", "defaults", "write", UPDATE_DOMAIN, key, "-bool", String(value)]);
					}
				},
			},
			{
				id: "macos.developer-dir",
				title: "~/Developer exists",
				async check() {
					return {
						ok: (await ctx.sh.run(["test", "-d", join(ctx.home, "Developer")])).code === 0,
					};
				},
				async apply() {
					await runOk(ctx.sh, ["mkdir", "-p", join(ctx.home, "Developer")]);
				},
			},
		];

		if (headless) {
			steps.push(
				{
					id: "macos.power",
					title: "Never sleeps; restarts after power loss; wakes for network",
					sudo: true,
					async check() {
						const current = parsePmset((await ctx.sh.run(["pmset", "-g", "custom"])).stdout);
						const wrong = Object.entries(headlessPower)
							.filter(([k, v]) => current[k] !== undefined && current[k] !== v)
							.map(([k]) => `${k}=${current[k]}`);
						const missing = ["sleep", "autorestart"].filter((k) => current[k] === undefined);
						if (missing.length)
							return {
								ok: false,
								detail: `pmset has no ${missing.join(", ")}`,
							};
						return wrong.length ? { ok: false, detail: wrong.join(", ") } : { ok: true };
					},
					async apply() {
						const args = Object.entries(headlessPower).flat();
						await runOk(ctx.sh, ["sudo", "pmset", "-a", ...args]);
					},
				},
				defaultsStep(ctx, {
					id: "macos.screensaver",
					title: "Screen saver off",
					domain: "com.apple.screensaver",
					key: "idleTime",
					type: "-int",
					value: "0",
					currentHost: true,
				}),
				{
					id: "macos.remote-login",
					title: "Remote Login (SSH) is on",
					manual: "System Settings → General → Sharing → Remote Login: on, for your account only.",
					async check() {
						return { ok: await serviceLoaded(ctx, "com.openssh.sshd") };
					},
				},
				{
					id: "macos.screen-sharing",
					title: "Screen Sharing is on",
					manual: "System Settings → General → Sharing → Screen Sharing: on, for your account only.",
					async check() {
						return { ok: await serviceLoaded(ctx, "com.apple.screensharing") };
					},
				},
				sshKeyOnly(ctx),
				{
					id: "macos.filevault",
					title: "FileVault is on",
					kind: "health",
					manual:
						"System Settings → Privacy & Security → FileVault → Turn On. Choose a local recovery key (not iCloud) and store it in your password manager.",
					async check() {
						const status = await ctx.sh.run(["fdesetup", "status"]);
						return {
							ok: status.stdout.includes("FileVault is On"),
							detail: status.stdout.trim(),
						};
					},
				},
			);
		}

		steps.push({
			id: "macos.disk",
			title: "At least 20% of the disk is free",
			kind: "health",
			async check() {
				const out = (await ctx.sh.run(["df", "-k", "/System/Volumes/Data"])).stdout.trim().split("\n").at(-1) ?? "";
				const [, size, , avail] = out.split(/\s+/).map(Number);
				if (!size || avail === undefined) return { ok: false, detail: "couldn't read disk usage" };
				const pct = Math.round((avail / size) * 100);
				return {
					ok: pct >= 20,
					detail: `${pct}% free (${Math.round(avail / 1024 / 1024)} GB)`,
				};
			},
		});
		return steps;
	},
};
