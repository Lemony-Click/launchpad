import type { Context, Module } from "../core/engine.ts";
import { interactiveOk, runOk } from "../core/shell.ts";

const XCODES = "/opt/homebrew/bin/xcodes";

interface SimRuntime {
	platform?: string;
	isAvailable?: boolean;
}

async function installedXcodes(ctx: Context): Promise<string[]> {
	const result = await ctx.sh.run(["/bin/sh", "-c", "ls -d /Applications/Xcode*.app 2>/dev/null"]);
	return result.stdout.split("\n").filter(Boolean);
}

/** Highest version by number (26.10 > 26.9); a plain `Xcode.app` counts as oldest. */
export function newestXcode(apps: string[]): string | undefined {
	const version = (path: string) => /Xcode[-_]?([\d.]*)/.exec(path)?.[1] ?? "";
	const collator = new Intl.Collator("en", { numeric: true });
	return [...apps].sort((a, b) => collator.compare(version(b), version(a)))[0];
}

/** `xcodes installed` prints e.g. `26.2 (17C52) (Selected)   /Applications/Xcode-26.2.0.app`. */
export function hasXcodeVersion(installedOutput: string, version: string): boolean {
	return installedOutput.split("\n").some((line) => line.startsWith(`${version} `) || line.startsWith(`${version}.`));
}

export const xcode: Module = {
	id: "xcode",
	title: "Xcode",
	enabled: (ctx) => ctx.settings.modules.xcode,
	packages: () => ({
		taps: ["xcodesorg/made"],
		formulae: ["xcodesorg/made/xcodes", "aria2"],
	}),
	steps(ctx) {
		const { version, platforms } = ctx.settings.xcode;
		return [
			{
				id: "xcode.installed",
				requires: ["homebrew.bundle"],
				title: `Xcode ${version} installed`,
				interactive: true,
				async check() {
					if (version === "latest") {
						const apps = await installedXcodes(ctx);
						return apps.length
							? { ok: true, detail: apps.join(", ") }
							: { ok: false, detail: "no Xcode in /Applications" };
					}
					const result = await ctx.sh.run([XCODES, "installed"]);
					return { ok: hasXcodeVersion(result.stdout, version) };
				},
				async apply() {
					// Signs in with your Apple developer account (and 2FA) to download from Apple.
					const target = version === "latest" ? ["--latest"] : [version];
					await interactiveOk(ctx.sh, [
						XCODES,
						"install",
						...target,
						"--experimental-unxip",
						"--empty-trash",
						"--select",
					]);
				},
			},
			{
				id: "xcode.selected",
				requires: ["xcode.installed"],
				title: "Command-line tools use the full Xcode",
				sudo: true,
				async check() {
					const path = (await ctx.sh.run(["xcode-select", "--print-path"])).stdout.trim();
					return { ok: path.startsWith("/Applications/Xcode"), detail: path };
				},
				async apply() {
					const app = newestXcode(await installedXcodes(ctx));
					if (!app) throw new Error("Xcode isn't installed yet");
					await runOk(ctx.sh, ["sudo", "xcode-select", "--switch", app]);
				},
			},
			{
				id: "xcode.first-launch",
				requires: ["xcode.selected"],
				title: "Xcode license accepted and first-launch components installed",
				sudo: true,
				async check() {
					const license = await ctx.sh.run(["xcodebuild", "-license", "check"]);
					const first = await ctx.sh.run(["xcodebuild", "-checkFirstLaunchStatus"]);
					return { ok: license.code === 0 && first.code === 0 };
				},
				async apply() {
					await runOk(ctx.sh, ["sudo", "xcodebuild", "-license", "accept"]);
					await runOk(ctx.sh, ["sudo", "xcodebuild", "-runFirstLaunch"]);
				},
			},
			...platforms.map((platform) => ({
				id: `xcode.platform-${platform.toLowerCase()}`,
				requires: ["xcode.first-launch"],
				title: `${platform} simulator runtime installed`,
				async check() {
					const result = await ctx.sh.run(["xcrun", "simctl", "list", "runtimes", "--json"]);
					try {
						const runtimes = (JSON.parse(result.stdout) as { runtimes: SimRuntime[] }).runtimes;
						return {
							ok: runtimes.some((r) => r.platform === platform && r.isAvailable),
						};
					} catch {
						return { ok: false, detail: "simctl unavailable" };
					}
				},
				async apply() {
					await interactiveOk(ctx.sh, ["xcodebuild", "-downloadPlatform", platform]);
				},
			})),
		];
	},
};

export const ANDROID_SDK_RELATIVE = "Library/Android/sdk";

export function androidImage(ctx: Context): string {
	const { api, image } = ctx.settings.android;
	return `system-images;android-${api};${image};arm64-v8a`;
}

export const android: Module = {
	id: "android",
	title: "Android emulator",
	enabled: (ctx) => ctx.settings.modules.android,
	packages: () => ({ casks: ["android-commandlinetools", "temurin@21"] }),
	steps(ctx) {
		const sdk = `${ctx.home}/${ANDROID_SDK_RELATIVE}`;
		const { api, avd, device } = ctx.settings.android;
		const image = androidImage(ctx);
		const packages = ["cmdline-tools;latest", "platform-tools", "emulator", `platforms;android-${api}`, image];
		const javaHome = async () => (await ctx.sh.run(["/usr/libexec/java_home", "-v", "21"])).stdout.trim();
		const sdkmanager = async (args: string[], input?: string) =>
			runOk(ctx.sh, ["/opt/homebrew/bin/sdkmanager", `--sdk_root=${sdk}`, ...args], {
				env: { JAVA_HOME: await javaHome() },
				input,
			});
		return [
			{
				id: "android.sdk",
				requires: ["homebrew.bundle"],
				title: `Android SDK, emulator and API ${api} image installed`,
				async check() {
					const dirs = [
						"cmdline-tools/latest",
						"platform-tools",
						"emulator",
						`platforms/android-${api}`,
						image.replaceAll(";", "/"),
					];
					const missing: string[] = [];
					for (const dir of dirs) {
						if ((await ctx.sh.run(["test", "-d", `${sdk}/${dir}`])).code !== 0) missing.push(dir);
					}
					return missing.length ? { ok: false, detail: `missing ${missing.join(", ")}` } : { ok: true };
				},
				async apply() {
					// Accepting the SDK licenses is part of installing; the list is Google's standard set.
					await sdkmanager(["--licenses"], "y\n".repeat(50));
					await sdkmanager(["--install", ...packages]);
				},
			},
			{
				id: "android.avd",
				requires: ["android.sdk"],
				title: `Emulator "${avd}" (${device}) exists`,
				async check() {
					return {
						ok: (await ctx.sh.run(["test", "-d", `${ctx.home}/.android/avd/${avd}.avd`])).code === 0,
					};
				},
				async apply() {
					await runOk(
						ctx.sh,
						[
							`${sdk}/cmdline-tools/latest/bin/avdmanager`,
							"create",
							"avd",
							"--name",
							avd,
							"--package",
							image,
							"--device",
							device,
						],
						{
							env: { JAVA_HOME: await javaHome(), ANDROID_HOME: sdk },
							input: "no\n",
						},
					);
				},
			},
		];
	},
};
