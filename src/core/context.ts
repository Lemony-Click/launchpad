import { mkdir, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Context } from "./engine.ts";
import { readText } from "./files.ts";
import { type Profile, parseProfile, resolveSettings } from "./profile.ts";
import { type Shell, systemShell } from "./shell.ts";

/** Machine-local state: which profile repository and which machine this Mac is. Never committed. */
export interface LocalConfig {
	profileRepo: string;
	machine: string;
}

export const home = process.env.HOME ?? homedir();
export const configDir = process.env.LAUNCHPAD_CONFIG_DIR ?? join(home, ".config", "launchpad");
export const configPath = join(configDir, "config.json");
export const stateDir = process.env.LAUNCHPAD_STATE_DIR ?? join(home, ".local", "state", "launchpad");
export const root = resolve(dirname(new URL(import.meta.url).pathname), "..", "..");

export function profileDir(): string {
	return process.env.LAUNCHPAD_PROFILE_DIR ?? join(configDir, "profile");
}

export async function readLocalConfig(): Promise<LocalConfig | undefined> {
	const text = await readText(configPath);
	if (!text) return undefined;
	const data = JSON.parse(text) as Partial<LocalConfig>;
	if (!data.profileRepo || !data.machine) return undefined;
	return { profileRepo: data.profileRepo, machine: data.machine };
}

export async function writeLocalConfig(config: LocalConfig): Promise<void> {
	await mkdir(configDir, { recursive: true });
	await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, {
		mode: 0o600,
	});
}

export async function loadProfile(dir = profileDir()): Promise<Profile> {
	const text = await readText(join(dir, "profile.toml"));
	if (text === undefined) {
		throw new Error(`No profile at ${dir}/profile.toml. Run \`launchpad setup\` first.`);
	}
	return parseProfile(text);
}

export class NotSetUpError extends Error {
	constructor() {
		super("This Mac isn't set up yet. Run `launchpad setup` first.");
	}
}

/** Build the context for the configured machine. Env overrides exist for tests and CI dry runs. */
export async function loadContext(sh: Shell = systemShell): Promise<Context> {
	const local = await readLocalConfig();
	const machine = process.env.LAUNCHPAD_MACHINE ?? local?.machine;
	if (!machine) throw new NotSetUpError();
	const dir = profileDir();
	const profile = await loadProfile(dir);
	return {
		sh,
		home,
		machine,
		profile,
		settings: resolveSettings(profile, machine),
		profileDir: dir,
		root,
		stateDir,
		user: process.env.USER ?? userInfo().username,
	};
}
