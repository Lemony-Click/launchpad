import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Module, runModules, type Step } from "../src/core/engine.ts";
import { managedBlock, managedFile, render, upsertBlock } from "../src/core/files.ts";
import { addProject, normalizeRepo, parseProjects, removeProject } from "../src/core/projects.ts";
import { withToolPath } from "../src/core/shell.ts";
import { fakeContext, silent } from "./helpers.ts";

describe("files", () => {
	test("upsertBlock appends once and replaces in place", () => {
		const first = upsertBlock("export A=1\n", "env", "source x");
		expect(first).toContain("export A=1");
		expect(upsertBlock(first, "env", "source x")).toBe(first);
		const changed = upsertBlock(`${first}\nexport B=2\n`, "env", "source y");
		expect(changed).toContain("source y");
		expect(changed).not.toContain("source x");
		expect(changed).toContain("export B=2");
		expect(changed.match(/>>> launchpad:env/g)).toHaveLength(1);
	});

	test("render fills placeholders and refuses unknown ones", () => {
		expect(render("hi {{ name }}", { name: "ada" })).toBe("hi ada");
		expect(() => render("{{missing}}", {})).toThrow(/missing/);
	});

	test("managed file and block steps converge and then report ok", async () => {
		const dir = mkdtempSync(join(tmpdir(), "launchpad-"));
		const file = managedFile({ id: "f", title: "f", path: join(dir, "a", "b.txt"), content: "x\n", backup: true });
		expect((await file.check()).ok).toBe(false);
		await file.apply?.();
		expect((await file.check()).ok).toBe(true);

		const rc = join(dir, ".zshrc");
		writeFileSync(rc, "# mine\n");
		const block = managedBlock({ id: "b", title: "b", path: rc, blockId: "x", body: "source y" });
		await block.apply?.();
		expect((await block.check()).ok).toBe(true);
		expect(readFileSync(rc, "utf8").startsWith("# mine\n")).toBe(true);
	});

	test("managed file keeps a one-time backup of an unmanaged original", async () => {
		const dir = mkdtempSync(join(tmpdir(), "launchpad-"));
		const path = join(dir, "settings.json");
		writeFileSync(path, "original");
		const step = managedFile({ id: "f", title: "f", path, content: "new", backup: true });
		await step.apply?.();
		expect(readFileSync(`${path}.pre-launchpad`, "utf8")).toBe("original");
		writeFileSync(path, "drifted");
		await step.apply?.();
		expect(readFileSync(`${path}.pre-launchpad`, "utf8")).toBe("original");
	});
});

describe("projects list", () => {
	test("parses comments, URLs and duplicates", () => {
		const parsed = parseProjects(
			"# mine\nAcme/site\nhttps://github.com/acme/site.git\ngit@github.com:Acme/api.git # api\n\nnot a repo\n",
		);
		expect(parsed.repos).toEqual(["Acme/site", "Acme/api"]);
		expect(parsed.errors).toEqual(['line 6: "not a repo" is not owner/repo']);
	});

	test("add is idempotent and remove keeps comments", () => {
		const text = "# keep\nacme/site\n";
		expect(addProject(text, "Acme/Site")).toBe(text);
		expect(addProject(text, "acme/api")).toBe("# keep\nacme/site\nacme/api\n");
		expect(removeProject("# keep\nacme/site # main\nacme/api\n", "ACME/SITE")).toBe("# keep\nacme/api\n");
	});

	test("normalizes repository references", () => {
		expect(normalizeRepo("https://github.com/a/b/")).toBe("a/b");
		expect(normalizeRepo("a/b/c")).toBeUndefined();
	});
});

describe("engine", () => {
	function step(id: string, state: { ok: boolean }, extra: Partial<Step> = {}): Step {
		return {
			id,
			title: id,
			check: async () => ({ ok: state.ok }),
			apply: async () => {
				state.ok = true;
			},
			...extra,
		};
	}

	function mod(steps: Step[]): Module {
		return { id: "m", title: "m", enabled: () => true, steps: () => steps };
	}

	test("plan changes nothing; apply converges and re-checks", async () => {
		const state = { ok: false };
		const ctx = fakeContext();
		const plan = await runModules([mod([step("m.a", state)])], ctx, { apply: false, interactive: false }, silent);
		expect(plan.map((r) => r.outcome)).toEqual(["pending"]);
		expect(state.ok).toBe(false);
		const applied = await runModules([mod([step("m.a", state)])], ctx, { apply: true, interactive: false }, silent);
		expect(applied.map((r) => r.outcome)).toEqual(["applied"]);
	});

	test("a step waits for the steps it requires", async () => {
		const blocked = { ok: false };
		const dependent = { ok: false };
		const steps = [
			step("m.manual", blocked, { apply: undefined }),
			step("m.after", dependent, { requires: ["m.manual"] }),
		];
		const reports = await runModules([mod(steps)], fakeContext(), { apply: true, interactive: true }, silent);
		expect(reports.map((r) => r.outcome)).toEqual(["manual", "skipped"]);
		expect(dependent.ok).toBe(false);
	});

	test("interactive steps are skipped without a terminal; health steps never apply", async () => {
		const a = { ok: false };
		const b = { ok: false };
		const steps = [step("m.i", a, { interactive: true }), step("m.h", b, { kind: "health" })];
		const reports = await runModules([mod(steps)], fakeContext(), { apply: true, interactive: false }, silent);
		expect(reports.map((r) => r.outcome)).toEqual(["skipped", "failed"]);
		expect(a.ok || b.ok).toBe(false);
	});

	test("a throwing check or apply becomes a failed step, not a crash", async () => {
		const steps: Step[] = [
			{ id: "m.c", title: "c", check: async () => Promise.reject(new Error("boom")) },
			{
				id: "m.d",
				title: "d",
				check: async () => ({ ok: false }),
				apply: async () => Promise.reject(new Error("nope")),
			},
		];
		const reports = await runModules([mod(steps)], fakeContext(), { apply: true, interactive: true }, silent);
		expect(reports.map((r) => [r.outcome, r.detail])).toEqual([
			["manual", "boom"],
			["failed", "nope"],
		]);
	});

	test("sudo steps are skipped when sudo isn't available", async () => {
		const state = { ok: false };
		const reports = await runModules(
			[mod([step("m.s", state, { sudo: true })])],
			fakeContext(),
			{ apply: true, interactive: false, sudo: false },
			silent,
		);
		expect(reports.map((r) => r.outcome)).toEqual(["skipped"]);
		expect(state.ok).toBe(false);
	});

	test("--only selects modules or steps", async () => {
		const steps = [step("m.a", { ok: false }), step("m.b", { ok: false })];
		const reports = await runModules(
			[mod(steps)],
			fakeContext(),
			{ apply: false, interactive: false, only: ["m.b"] },
			silent,
		);
		expect(reports.map((r) => r.step.id)).toEqual(["m.b"]);
	});
});

describe("tool path", () => {
	test("adds Homebrew and ~/.local/bin in front, once", () => {
		expect(withToolPath("/usr/bin:/bin", "/Users/a")).toBe(
			"/Users/a/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/bin:/bin",
		);
		expect(withToolPath("/opt/homebrew/bin:/usr/bin", "/Users/a")).toBe(
			"/Users/a/.local/bin:/opt/homebrew/sbin:/opt/homebrew/bin:/usr/bin",
		);
		expect(withToolPath(undefined, "/h").endsWith("/usr/bin:/bin:/usr/sbin:/sbin")).toBe(true);
	});
});
