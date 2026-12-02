# Agent guide

Launchpad sets up and maintains macOS development machines. It is public: never add names, email addresses, hostnames, IP addresses, project lists or credentials. Those belong in a user's private profile.

## Map

| Path | Holds |
|---|---|
| `bootstrap.sh` | POSIX sh entry point for a bare Mac. Keep it small and shellcheck-clean. |
| `src/cli.ts` | Command dispatch. |
| `src/core/` | Engine (steps, check/apply, `requires`), profile schema, shell wrapper, managed files, UI. |
| `src/modules/` | One module per area. Each declares Homebrew packages and steps. Order lives in `src/modules/index.ts`. |
| `src/commands/` | `setup`, `plan`/`apply`/`doctor` (converge), `projects`, `update`, `reboot`, `unlock`. |
| `profile.example/` | The template for a user's private profile, documenting every option. |
| `docs/decisions/` | Why things are the way they are. Read before changing a module's approach. |
| `docs/runbooks/` | Procedures for people: setting up a new Mac, and day-to-day operation. |

## Rules

1. `bun run check` (Biome, TypeScript, tests) passes before every commit. Run `shellcheck -s sh bootstrap.sh` after changing the bootstrap.
2. Checks are read-only and never throw. All side effects go through `ctx.sh` so tests can fake them.
3. `plan` must never change the machine. Try changes with `LAUNCHPAD_PROFILE_DIR=profile.example LAUNCHPAD_MACHINE=mac-01 bun src/cli.ts plan`.
4. New settings go in the zod schema in `src/core/profile.ts` with a default, and in `profile.example/profile.toml` with a comment.
5. A step that needs a person (Apple ID, 2FA, browser sign-in) is `interactive: true` or has `manual` instructions. Prefer device-code sign-ins that work over SSH.
6. Pin what we control (the Bun version in `mise.toml`, dependencies in `package.json`). Leave self-updating vendor tools (Claude Code, T3) to update themselves.
7. Commit messages explain why.
