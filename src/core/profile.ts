import { z } from "zod";

/**
 * A profile is the private half of Launchpad: who you are, which machines exist and what
 * each one runs. It lives in its own (private) Git repository as `profile.toml`, next to
 * `projects.txt`. Top-level `[settings]` apply to every machine; `[machines.<name>]`
 * overrides them. Tables merge key by key; arrays replace.
 */

const brewSchema = z
	.object({
		taps: z.array(z.string()).default([]),
		formulae: z.array(z.string()).default([]),
		casks: z.array(z.string()).default([]),
	})
	.strict();

export const settingsSchema = z
	.object({
		/** `headless` adds the always-on server settings: no sleep, restart on power loss, key-only SSH. */
		role: z.enum(["workstation", "headless"]).default("workstation"),
		modules: z
			.object({
				agents: z.boolean().default(true),
				t3: z.boolean().default(true),
				rust: z.boolean().default(true),
				xcode: z.boolean().default(true),
				android: z.boolean().default(false),
				vscode: z.boolean().default(true),
				orbstack: z.boolean().default(true),
				projects: z.boolean().default(true),
			})
			.strict()
			.prefault({}),
		/** `daemon` runs the open-source tailscaled at boot, before login. `app` is the GUI app. */
		tailscale: z.enum(["daemon", "app", "none"]).default("app"),
		t3: z
			.object({
				/** Accept connections from the LAN and tailnet (pairing still required). */
				lan: z.boolean().default(true),
				/** T3 Connect: reach this machine through T3's hosted relay with a T3 account. */
				connect: z.boolean().default(false),
				/** Release train. Every machine that moves threads between each other should match. */
				channel: z.enum(["stable", "nightly", "preview"]).default("stable"),
			})
			.strict()
			.prefault({}),
		/** Global mise tools. Projects override these with their own version files. */
		runtimes: z.record(z.string(), z.string()).default({
			node: "lts",
			bun: "latest",
			python: "3.14",
			uv: "latest",
		}),
		xcode: z
			.object({
				/** `latest` or an exact version such as `26.2`. */
				version: z.string().default("latest"),
				/** Simulator platforms to download after Xcode installs. */
				platforms: z.array(z.enum(["iOS", "watchOS", "tvOS", "visionOS"])).default(["iOS"]),
			})
			.strict()
			.prefault({}),
		android: z
			.object({
				api: z.number().int().default(36),
				image: z.string().default("google_apis"),
				avd: z.string().default("launchpad"),
				device: z.string().default("pixel_8"),
			})
			.strict()
			.prefault({}),
		vscode: z
			.object({
				extensions: z.array(z.string()).default([]),
				/** Merged over Launchpad's defaults in settings.json. */
				settings: z.record(z.string(), z.unknown()).default({}),
			})
			.strict()
			.prefault({}),
		brew: brewSchema.prefault({}),
		/** How to reach this machine's LAN address from elsewhere, for `launchpad unlock`. */
		network: z
			.object({
				lan_address: z.string().optional(),
				jump: z.string().optional(),
				user: z.string().optional(),
			})
			.strict()
			.prefault({}),
	})
	.strict();

export type Settings = z.infer<typeof settingsSchema>;

const profileSchema = z
	.object({
		identity: z
			.object({
				name: z.string().min(1),
				email: z.string().email(),
				github: z.string().min(1),
			})
			.strict(),
		naming: z
			.object({
				/** New machines are suggested as `<prefix><two-digit number>`. */
				prefix: z.string().default("mac-"),
			})
			.strict()
			.prefault({}),
		settings: z.record(z.string(), z.unknown()).default({}),
		machines: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
	})
	.strict();

export type Profile = z.infer<typeof profileSchema>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Tables merge key by key; anything else (arrays included) replaces. */
export function deepMerge(base: unknown, override: unknown): unknown {
	if (!isPlainObject(base) || !isPlainObject(override)) return override === undefined ? base : override;
	const out: Record<string, unknown> = { ...base };
	for (const [key, value] of Object.entries(override)) out[key] = deepMerge(base[key], value);
	return out;
}

function formatIssues(error: z.ZodError, where: string): string {
	return error.issues
		.map((issue) => `  ${where}${issue.path.length ? `.${issue.path.join(".")}` : ""}: ${issue.message}`)
		.join("\n");
}

export class ProfileError extends Error {}

export function parseProfile(tomlText: string): Profile {
	let raw: unknown;
	try {
		raw = Bun.TOML.parse(tomlText);
	} catch (error) {
		throw new ProfileError(`profile.toml is not valid TOML: ${String(error)}`);
	}
	const parsed = profileSchema.safeParse(raw);
	if (!parsed.success) throw new ProfileError(`profile.toml is invalid:\n${formatIssues(parsed.error, "profile")}`);
	// Validate every machine's effective settings now, so a typo fails early on any machine.
	for (const name of ["", ...Object.keys(parsed.data.machines)]) resolveSettings(parsed.data, name || undefined);
	return parsed.data;
}

export function resolveSettings(profile: Profile, machine?: string): Settings {
	const override = machine ? (profile.machines[machine] ?? {}) : {};
	const merged = deepMerge(profile.settings, override);
	const parsed = settingsSchema.safeParse(merged);
	if (!parsed.success) {
		const where = machine ? `machines.${machine}` : "settings";
		throw new ProfileError(`profile.toml is invalid:\n${formatIssues(parsed.error, where)}`);
	}
	const settings = parsed.data;
	// A headless machine has no one at the keyboard, so Tailscale must run before login.
	if (settings.role === "headless" && !hasExplicitTailscale(profile, machine)) settings.tailscale = "daemon";
	return settings;
}

function hasExplicitTailscale(profile: Profile, machine?: string): boolean {
	return "tailscale" in profile.settings || (machine !== undefined && "tailscale" in (profile.machines[machine] ?? {}));
}

/** Suggest `<prefix>NN` with the lowest number not already used in the profile. */
export function suggestMachineName(profile: Profile): string {
	const prefix = profile.naming.prefix;
	const used = new Set(Object.keys(profile.machines));
	for (let n = 1; n < 100; n++) {
		const name = `${prefix}${String(n).padStart(2, "0")}`;
		if (!used.has(name)) return name;
	}
	throw new ProfileError(`no free machine name left for prefix ${prefix}`);
}

const hostnamePattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isValidMachineName(name: string): boolean {
	return hostnamePattern.test(name);
}
