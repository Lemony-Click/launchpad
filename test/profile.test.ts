import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	deepMerge,
	isValidMachineName,
	parseProfile,
	resolveSettings,
	suggestMachineName,
} from "../src/core/profile.ts";
import { appendMachine, renderNewProfile } from "../src/core/profile-repo.ts";

const example = readFileSync(new URL("../profile.example/profile.toml", import.meta.url), "utf8");

const minimal = `
[identity]
name = "Test"
email = "test@example.com"
github = "test"
`;

describe("profile", () => {
	test("the shipped example is valid", () => {
		const profile = parseProfile(example);
		expect(Object.keys(profile.machines)).toEqual(["mac-01"]);
	});

	test("machine settings override shared ones; tables merge, arrays replace", () => {
		const profile = parseProfile(example);
		const shared = resolveSettings(profile);
		const mini = resolveSettings(profile, "mac-01");
		expect(shared.role).toBe("workstation");
		expect(mini.role).toBe("headless");
		expect(mini.modules.android).toBe(true);
		expect(mini.modules.xcode).toBe(true);
		expect(mini.network.lan_address).toBe("192.168.1.20");
	});

	test("defaults fill everything a minimal profile leaves out", () => {
		const settings = resolveSettings(parseProfile(minimal), "anything");
		expect(settings.role).toBe("workstation");
		expect(settings.tailscale).toBe("app");
		expect(settings.t3).toEqual({ lan: true, connect: false, channel: "stable" });
		expect(settings.runtimes.node).toBe("lts");
	});

	test("headless machines run the Tailscale daemon unless the profile says otherwise", () => {
		const headless = parseProfile(
			`${minimal}\n[machines.a]\nrole = "headless"\n[machines.b]\nrole = "headless"\ntailscale = "app"\n`,
		);
		expect(resolveSettings(headless, "a").tailscale).toBe("daemon");
		expect(resolveSettings(headless, "b").tailscale).toBe("app");
	});

	test("unknown keys and bad values are rejected with their location", () => {
		expect(() => parseProfile(`${minimal}\n[settings]\nrol = "headless"\n`)).toThrow(/settings/);
		expect(() => parseProfile(`${minimal}\n[machines.x]\nrole = "server"\n`)).toThrow(/machines\.x\.role/);
		expect(() => parseProfile("not toml = = =")).toThrow(/not valid TOML/);
	});

	test("suggests the lowest free two-digit name", () => {
		const profile = parseProfile(`${minimal}\n[naming]\nprefix = "box-"\n[machines.box-01]\n`);
		expect(suggestMachineName(profile)).toBe("box-02");
		expect(suggestMachineName(parseProfile(minimal))).toBe("mac-01");
	});

	test("a new profile drops the sample machine and refuses bad identities", () => {
		const text = renderNewProfile(
			example,
			{ name: "Bea", email: "1+bea@users.noreply.github.com", github: "bea" },
			"box-",
		);
		const profile = parseProfile(text);
		expect(profile.identity.name).toBe("Bea");
		expect(profile.naming.prefix).toBe("box-");
		expect(Object.keys(profile.machines)).toEqual([]);
		expect(() => renderNewProfile(example, { name: "", email: "x@y.co", github: "b" }, "a-")).toThrow(/identity\.name/);
		expect(() => renderNewProfile(example, { name: "B", email: "nope", github: "b" }, "a-")).toThrow(/identity\.email/);
	});

	test("appended machines parse", () => {
		const text = appendMachine(minimal, "mac-07", {
			role: "headless",
			modules: { android: true, xcode: false },
			network: { lan_address: "192.168.1.30", jump: "me@gw" },
		});
		const settings = resolveSettings(parseProfile(text), "mac-07");
		expect(settings.role).toBe("headless");
		expect(settings.modules.android).toBe(true);
		expect(settings.modules.xcode).toBe(false);
		expect(settings.network).toEqual({ lan_address: "192.168.1.30", jump: "me@gw" });
		const bare = resolveSettings(parseProfile(appendMachine(minimal, "mac-08", { role: "workstation" })), "mac-08");
		expect(bare.modules.xcode).toBe(true);
	});

	test("machine names are valid hostnames", () => {
		expect(isValidMachineName("box-01")).toBe(true);
		expect(isValidMachineName("Box")).toBe(false);
		expect(isValidMachineName("-x")).toBe(false);
		expect(isValidMachineName("a_b")).toBe(false);
	});

	test("deepMerge keeps base keys and replaces arrays", () => {
		expect(deepMerge({ a: { b: 1, c: [1, 2] } }, { a: { c: [3] } })).toEqual({ a: { b: 1, c: [3] } });
		expect(deepMerge({ a: 1 }, undefined)).toEqual({ a: 1 });
	});
});
