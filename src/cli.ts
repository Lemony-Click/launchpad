#!/usr/bin/env bun
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };
import { converge } from "./commands/converge.ts";
import { rebootCommand, unlockCommand, updateCommand } from "./commands/maintenance.ts";
import { projectsCommand } from "./commands/projects.ts";
import { setupCommand } from "./commands/setup.ts";
import { NotSetUpError } from "./core/context.ts";
import { ProfileError } from "./core/profile.ts";
import { CommandError, withToolPath } from "./core/shell.ts";

const help = `Launchpad ${pkg.version}: set up and keep up a Mac for development.

Usage: launchpad <command> [options]

  setup               First run: GitHub sign-in, profile, machine name, then apply
  plan                Show what apply would change (default; changes nothing)
  apply               Bring this Mac to the state in your profile
  doctor              Check everything, including steps only you can do; exits 1 on problems
  projects <command>  Manage ~/Developer from your profile's project list (see \`projects help\`)
  update              Update Launchpad, Homebrew, runtimes, agents and T3
  reboot              Restart and come back unattended (FileVault authenticated restart)
  unlock <machine>    From another computer: unlock a Mac waiting at the FileVault screen

Options:
  --only <ids>        Comma-separated module or step ids (plan, apply, doctor)
  --verbose           Show details for steps that are already fine
  --yes               Don't ask for confirmation (reboot)
  --host, --jump, --user
                      Override the profile's LAN address, jump host and user (unlock)
  --version, --help`;

async function main(argv: string[]): Promise<number> {
	process.env.PATH = withToolPath(process.env.PATH, process.env.HOME ?? homedir());
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		strict: false,
		options: {
			only: { type: "string" },
			verbose: { type: "boolean", default: false },
			yes: { type: "boolean", default: false },
			host: { type: "string" },
			jump: { type: "string" },
			user: { type: "string" },
			version: { type: "boolean", default: false },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	const [command = "plan", ...rest] = positionals;
	if (values.version) {
		console.log(pkg.version);
		return 0;
	}
	if (values.help || command === "help") {
		console.log(help);
		return 0;
	}
	const only = typeof values.only === "string" ? values.only.split(",").map((s) => s.trim()) : undefined;
	const verbose = values.verbose === true;
	switch (command) {
		case "setup":
			return setupCommand();
		case "plan":
		case "apply":
		case "doctor":
			return converge(command, { only, verbose });
		case "projects":
			return projectsCommand(rest);
		case "update":
			return updateCommand();
		case "reboot":
			return rebootCommand({ yes: values.yes === true });
		case "unlock":
			return unlockCommand(rest[0], {
				host: typeof values.host === "string" ? values.host : undefined,
				jump: typeof values.jump === "string" ? values.jump : undefined,
				user: typeof values.user === "string" ? values.user : undefined,
			});
		default:
			console.error(`Unknown command: ${command}\n\n${help}`);
			return 1;
	}
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	if (error instanceof NotSetUpError || error instanceof ProfileError || error instanceof CommandError) {
		console.error(`\n${error.message}`);
	} else {
		console.error(error);
	}
	process.exitCode = 1;
}
