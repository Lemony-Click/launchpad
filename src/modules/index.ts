import type { Module } from "../core/engine.ts";
import { agents, t3 } from "./agents.ts";
import { android, xcode } from "./apple.ts";
import { orbstack, vscode } from "./apps.ts";
import { git } from "./git.ts";
import { core, homebrew } from "./homebrew.ts";
import { macos } from "./macos.ts";
import { projects } from "./projects.ts";
import { runtimes, rust } from "./runtimes.ts";
import { shell } from "./shell.ts";
import { tailscale } from "./tailscale.ts";

/**
 * Every module, in the order they run. Packages are declared by each module but installed
 * together by `homebrew`, which therefore runs before anything that needs them.
 */
export const modules: Module[] = [
	core,
	homebrew(() => modules),
	macos,
	shell,
	git,
	runtimes,
	rust,
	tailscale,
	agents,
	t3,
	xcode,
	android,
	vscode,
	orbstack,
	projects,
];
