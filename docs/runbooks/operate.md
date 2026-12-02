# Operate a Launchpad Mac

## Day to day

| Task | Command |
|---|---|
| Is everything right? | `launchpad doctor` |
| Update tools (weekly) | `launchpad update`, then `launchpad apply` if Launchpad changed |
| Start a new project | `launchpad projects add owner/repo` (adds it to every machine) |
| Pick up projects added elsewhere | `launchpad projects sync` |
| What hasn't been pushed? | `launchpad projects status` |
| Change settings | Edit `profile.toml` in the profile repo, push, then `launchpad apply` on the machine |

## Restarts

- **Planned** (macOS update, maintenance): `launchpad reboot`. FileVault's authenticated restart unlocks the disk once, so the Mac returns without anyone at the keyboard.
- **macOS updates**: `launchpad update` lists them. Install them from System Settings over Screen Sharing. If the Mac then waits at the FileVault screen, unlock it as below. After a major macOS upgrade, run `launchpad doctor`: Apple sometimes resets power settings.
- **Unplanned** (power loss, crash): the Mac waits at the FileVault screen. From another computer: `launchpad unlock <machine>`. It connects through the profile's jump host when one is set.
  - `unlock` reads the machine's address from your profile clone at `~/.config/launchpad/profile`, so the other computer needs Launchpad set up (a workstation profile is fine), or pass `--host`, `--jump` and `--user`.
  - Without Launchpad: `ssh -J <jump> <user>@<lan-address>`, enter the password, and wait about a minute.
  - If T3 doesn't come back, log in once over Screen Sharing.

## Screen Sharing

Use Screen Sharing over Tailscale (`vnc://<machine>`). Without a display attached, a headless Mac offers a soft 1920×1080; an HDMI dummy plug gives sharper resolutions if you need them.

## If the machine is lost or retired

1. GitHub → Settings → SSH and GPG keys: delete the machine's signing key (it's named after the machine). Also review active `gh` sessions.
2. Tailscale admin console: remove the machine.
3. Claude and Codex: sign out the sessions in their account settings.
4. T3: on another host, `t3 auth session list` / `revoke` for the machine's sessions.
5. Remove `[machines.<name>]` from the profile.
