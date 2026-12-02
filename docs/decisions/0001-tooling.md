# 1. A small TypeScript engine over Homebrew Bundle and mise

Date: 2026-12-02. Status: accepted.

## Context

Setup has to work on a bare Mac, run again safely at any time, show what it would change before changing it, and stay easy to extend. Much of it is outside any package manager: macOS settings, launchd services, sign-ins, Xcode and Android SDKs.

## Options

| Option | For | Against |
|---|---|---|
| nix-darwin + home-manager | Fully declarative, rollback | Casks, Xcode and App Store apps still go through Homebrew; daily-updating agent CLIs fight pinning; macOS upgrades can break the Nix install; steep learning curve |
| Shell scripts + chezmoi | No runtime; very common | Hard to test; idempotence and plan output are hand-rolled; two tools, two models |
| Ansible | Mature, idempotent | Python and YAML for one Mac; thin macOS modules |
| **TypeScript on Bun over Homebrew Bundle and mise** | Typed, testable steps with `check`/`apply`; real `plan`; prompts; uses the standard tools underneath | Needs a runtime, so the bootstrap must install one first |

## Decision

A POSIX `sh` bootstrap installs the Command Line Tools, Homebrew and mise. mise installs the Bun version pinned in this repository, and Launchpad runs on it. Modules declare Homebrew packages, which are installed together through one generated Brewfile, plus steps with read-only checks. Language runtimes use mise, except Rust, which uses rustup because `rust-toolchain.toml` is the Rust standard. Launchpad manages dotfiles itself: whole files it owns, and marked blocks inside files you own.

## Consequences

- `plan` is trustworthy because checks are read-only by contract, and CI runs `plan` against the example profile.
- Adding a tool usually means adding one package name or one step.
- Launchpad depends on Bun, but it pins its own version, separate from your projects'.
