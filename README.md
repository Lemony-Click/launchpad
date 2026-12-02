# Launchpad

[![CI](https://github.com/Lemony-Click/launchpad/actions/workflows/ci.yml/badge.svg)](https://github.com/Lemony-Click/launchpad/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Reproducible setup for Apple silicon Macs used for software development, including headless Macs that serve as remote hosts for coding agents. One command takes a new or wiped Mac to a working, reachable machine, and `launchpad apply` keeps it that way.

```sh
curl -fsSL https://raw.githubusercontent.com/Lemony-Click/launchpad/main/bootstrap.sh | sh
```

To read the script before running it:

```sh
curl -fsSLo bootstrap.sh https://raw.githubusercontent.com/Lemony-Click/launchpad/main/bootstrap.sh
less bootstrap.sh && sh bootstrap.sh
```

## Requirements

- A Mac with Apple silicon, running macOS 26 or later
- An administrator account, and a GitHub account for your private profile
- For headless Macs: Remote Login turned on, and Ethernet for remote FileVault unlock

## What it sets up

| Area | Details |
|---|---|
| Packages | One Homebrew Bundle, built from the enabled modules plus extras from your profile. |
| Runtimes | mise for Node (LTS), Bun, Python and uv. Projects pin their own versions with `mise.toml`, `.node-version`, `.nvmrc`, `.bun-version` or `.python-version`. Rust comes from rustup and honors `rust-toolchain.toml`. |
| Coding agents | Claude Code (native installer, self-updating) and Codex. Both sign in with flows that work over SSH. |
| Remote access | T3 Code's background service on the LAN and tailnet. Tailscale runs as a boot-time daemon on headless Macs. Key-only SSH and Screen Sharing. |
| Apple platforms | Xcode, latest or pinned, installed with `xcodes`. Simulator runtimes, license and first-launch setup. |
| Android | Command-line SDK, emulator, an arm64 system image and a ready AVD. No Android Studio required. |
| Editor | VS Code with AI features, accounts, telemetry and experiments off. |
| Containers | OrbStack, started at login. |
| Projects | Your private project list, cloned into `~/Developer/<owner>/<repo>`. |
| Headless operation | No sleep, restart after power loss, wake on network, manual macOS update installs, FileVault-aware restart and unlock. |

## Usage

```text
launchpad setup               First run: GitHub sign-in, profile, machine name, then apply
launchpad plan                Show what apply would change (default; read-only)
launchpad apply               Bring this Mac to the state in your profile
launchpad doctor              Check everything, including steps only you can do
launchpad projects <command>  list | status | sync | add <owner/repo> | remove <owner/repo>
launchpad update              Update Launchpad, Homebrew, runtimes, Rust, Claude Code and T3
launchpad reboot              Restart and return unattended (FileVault authenticated restart)
launchpad unlock <machine>    From another computer: unlock a Mac at the FileVault screen
```

`--only <id,…>` limits `plan`, `apply` and `doctor` to some modules or steps. `--verbose` adds detail for steps that are already fine. `doctor` exits non-zero when anything needs attention.

## Profiles

Everything personal lives in a separate **private** repository, which `launchpad setup` creates or clones into `~/.config/launchpad/profile`:

- `profile.toml` holds your identity, shared `[settings]` and per-machine `[machines.<name>]` overrides. [profile.example/profile.toml](profile.example/profile.toml) documents every option.
- `projects.txt` lists one `owner/repo` per line. `launchpad projects add` commits and pushes the change, and other machines pick it up with `launchpad projects sync`.

This repository holds no personal names, addresses or project lists.

## How it works

Launchpad is a set of modules. Each declares the Homebrew packages it needs and a list of **steps**. Every step has a read-only `check`, and an `apply` where the work can be automated. A step can require earlier steps, and it waits until they pass.

- `plan` runs every check and changes nothing.
- `apply` fixes whatever is out of place, then checks again.
- Steps only a person can do, such as sign-ins and privacy permissions, carry instructions, and `doctor` lists them.

Launchpad owns a few files outright: it reports drift and keeps a one-time `.pre-launchpad` backup. In files you own, such as `~/.zshrc`, it inserts clearly marked blocks.

The [documentation](docs/README.md) covers the design decisions (tooling, headless remote access, accounts and secrets) and the runbooks (setting up a new Mac, day-to-day operation, restarts and recovery).

## Development

```sh
mise install     # the Bun version this repository pins
bun install
bun run check    # Biome, TypeScript and tests
LAUNCHPAD_PROFILE_DIR=profile.example LAUNCHPAD_MACHINE=mac-01 bun src/cli.ts plan
```

Because `plan` is read-only, the last command is a safe way to try a change against a real Mac. Read [AGENTS.md](AGENTS.md) for the project's conventions before contributing.

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[MIT](LICENSE) © Lemony Click
