import { join } from "node:path";
import * as p from "@clack/prompts";
import { z } from "zod";
import { profileDir, readLocalConfig, root, writeLocalConfig } from "../core/context.ts";
import { readText } from "../core/files.ts";
import { isValidMachineName, parseProfile, resolveSettings, suggestMachineName } from "../core/profile.ts";
import {
	appendMachine,
	cloneProfile,
	commitProfile,
	hasOrigin,
	initProfile,
	isGitRepo,
	publishProfile,
	pullProfile,
} from "../core/profile-repo.ts";
import { interactiveOk, runOk, systemShell as sh } from "../core/shell.ts";
import { converge } from "./converge.ts";

function bail(value: unknown): asserts value is string | boolean {
	if (p.isCancel(value)) {
		p.cancel("Setup stopped. Run `launchpad setup` again to continue where you left off.");
		process.exit(130);
	}
}

async function ensureGitHub(): Promise<string> {
	if ((await sh.run(["gh", "auth", "status", "--hostname", "github.com"])).code !== 0) {
		p.log.step("Sign in to GitHub. Open the link on any device and enter the code.");
		await interactiveOk(sh, [
			"gh",
			"auth",
			"login",
			"--hostname",
			"github.com",
			"--git-protocol",
			"https",
			"--web",
			"--scopes",
			"admin:ssh_signing_key",
		]);
	}
	await runOk(sh, ["gh", "auth", "setup-git", "--hostname", "github.com"]);
	return runOk(sh, ["gh", "api", "user", "--jq", ".login"]);
}

async function askRepo(login: string, existingRepo?: string): Promise<string> {
	const repo = await p.text({
		message: "Private profile repository (machines, identity, projects)",
		initialValue: existingRepo ?? `${login}/launchpad-profile`,
		validate: (v) => (v && /^[\w.-]+\/[\w.-]+$/.test(v) ? undefined : "Use owner/repo"),
	});
	bail(repo);
	return repo;
}

async function ensureProfile(login: string, existingRepo?: string): Promise<string> {
	const dir = profileDir();
	if (await isGitRepo(dir)) {
		if (!(await hasOrigin(sh, dir))) {
			// An earlier run created the profile locally but didn't finish publishing it.
			p.log.step("Your profile was created here but never pushed; publishing it now.");
			const repo = await askRepo(login, existingRepo);
			await publishProfile(sh, repo, dir);
			return repo;
		}
		await pullProfile(sh, dir);
		const remote = await runOk(sh, ["gh", "repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], {
			cwd: dir,
		});
		p.log.success(`Profile ${remote} is up to date.`);
		return remote;
	}
	const repo = await askRepo(login, existingRepo);
	if ((await sh.run(["gh", "repo", "view", repo, "--json", "name"])).code === 0) {
		await cloneProfile(sh, repo, dir);
		p.log.success(`Cloned ${repo}.`);
		return repo;
	}
	const create = await p.confirm({ message: `${repo} doesn't exist. Create it as a private repository?` });
	bail(create);
	if (!create) throw new Error("A profile repository is required.");
	const user = JSON.parse(await runOk(sh, ["gh", "api", "user"])) as { id: number; name?: string | null };
	const name = await p.text({
		message: "Your name for Git commits",
		initialValue: user.name ?? "",
		validate: (v) => (v?.trim() ? undefined : "Required"),
	});
	bail(name);
	const email = await p.text({
		message: "Email for Git commits (the GitHub noreply address keeps yours private)",
		initialValue: `${user.id}+${login}@users.noreply.github.com`,
		validate: (v) => (v && z.email().safeParse(v.trim()).success ? undefined : "Enter an email address"),
	});
	bail(email);
	const prefix = await p.text({
		message: "Machine name prefix (machines are suggested as <prefix>01, <prefix>02, …)",
		initialValue: "mac-",
		validate: (v) => (v && /^[a-z0-9-]+$/.test(v) ? undefined : "Lowercase letters, digits and hyphens"),
	});
	bail(prefix);
	await initProfile(sh, { dir, root, identity: { name: name.trim(), email: email.trim(), github: login }, prefix });
	await publishProfile(sh, repo, dir);
	p.log.success(`Created ${repo} (private).`);
	return repo;
}

async function ensureMachine(existing?: string): Promise<string> {
	const dir = profileDir();
	const path = join(dir, "profile.toml");
	const text = (await readText(path)) ?? "";
	const profile = parseProfile(text);
	const known = Object.keys(profile.machines);
	const options = [
		...known.map((name) => ({
			value: name,
			label: name,
			hint: "existing machine in your profile",
		})),
		{
			value: "__new__",
			label: "A new machine",
			hint: `suggested name ${suggestMachineName(profile)}`,
		},
	];
	let name: string;
	if (existing && known.includes(existing)) {
		name = existing;
	} else {
		const choice = await p.select({
			message: "Which machine is this Mac?",
			options,
			initialValue: "__new__",
		});
		bail(choice);
		name = String(choice);
	}
	if (name !== "__new__") return name;

	const typed = await p.text({
		message: "Name for this Mac (hostname, Tailscale name)",
		initialValue: suggestMachineName(profile),
		validate: (v) =>
			v && isValidMachineName(v)
				? known.includes(v)
					? "That name is taken"
					: undefined
				: "Lowercase letters, digits and hyphens",
	});
	bail(typed);
	const role = await p.select({
		message: "What kind of machine is it?",
		options: [
			{
				value: "headless",
				label: "Headless",
				hint: "no monitor; always on; reached over SSH, Screen Sharing and T3",
			},
			{
				value: "workstation",
				label: "Workstation",
				hint: "a Mac someone sits at",
			},
		],
	});
	bail(role);
	// Offer every module, starting from the profile's shared choices; record only the differences.
	const shared = resolveSettings(profile).modules as Record<string, boolean>;
	const chosen = await p.multiselect({
		message: "Modules for this Mac (space toggles, enter confirms)",
		options: Object.keys(shared).map((id) => ({ value: id, label: id })),
		initialValues: Object.keys(shared).filter((id) => shared[id]),
		required: false,
	});
	if (p.isCancel(chosen)) bail(chosen);
	const picked = new Set(chosen as string[]);
	const modules = Object.fromEntries(
		Object.keys(shared)
			.filter((id) => picked.has(id) !== shared[id])
			.map((id) => [id, picked.has(id)]),
	);
	let network: { lan_address?: string; jump?: string } | undefined;
	if (role === "headless") {
		const detected = (await sh.run(["ipconfig", "getifaddr", "en0"])).stdout.trim();
		const lan = await p.text({
			message: "This Mac's LAN address, for remote FileVault unlock (reserve it on your router)",
			initialValue: detected,
		});
		bail(lan);
		const jump = await p.text({
			message: "SSH jump host on the LAN that you can reach from away, for example user@host (optional)",
			initialValue: "",
		});
		bail(jump);
		network = { lan_address: lan.trim() || undefined, jump: jump.trim() || undefined };
	}
	await Bun.write(path, appendMachine(text, typed, { role: role as "headless" | "workstation", modules, network }));
	parseProfile((await readText(path)) ?? "");
	await commitProfile(sh, dir, profile.identity, `Add machine ${typed}`, ["profile.toml"]);
	p.log.success(`Added ${typed} to your profile.`);
	return typed;
}

export async function setupCommand(): Promise<number> {
	if (!process.stdin.isTTY) {
		console.error("launchpad setup asks questions; run it in a terminal.");
		return 1;
	}
	p.intro("Launchpad setup");
	const local = await readLocalConfig();
	const login = await ensureGitHub();
	p.log.success(`GitHub: signed in as ${login}.`);
	const repo = await ensureProfile(login, local?.profileRepo);
	const machine = await ensureMachine(local?.machine);
	await writeLocalConfig({ profileRepo: repo, machine });

	p.log.step("Checking this Mac against your profile…");
	await converge("plan", { verbose: false });
	const go = await p.confirm({
		message: "Apply now? Long downloads such as Xcode run in this terminal.",
	});
	bail(go);
	if (!go) {
		p.outro("Run `launchpad apply` whenever you're ready.");
		return 0;
	}
	const code = await converge("apply", { verbose: false });
	p.note(
		[
			"Pair T3 Code from your laptop and phone:   t3 pair",
			"Check everything at any time:               launchpad doctor",
			"Planned restarts that come back unattended: launchpad reboot",
		].join("\n"),
		"Next",
	);
	p.outro(
		code === 0 ? "This Mac is ready." : "Some steps need attention; see above, then run `launchpad apply` again.",
	);
	return code;
}
