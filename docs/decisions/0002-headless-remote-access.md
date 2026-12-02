# 2. Headless Macs: FileVault on, Tailscale daemon, T3 as a login service

Date: 2026-12-02. Status: accepted; verify the post-unlock session on first hardware.

## Context

A headless Mac must be reachable at any time, including after a restart, with no monitor or keyboard attached. Three facts constrain the design:

1. T3 Code's background service is a per-user LaunchAgent: it runs after login and stops at logout. The iOS Simulator also needs a GUI session.
2. Tailscale's App Store and Standalone apps run only after login. The open-source `tailscaled` runs as a LaunchDaemon at boot, and can also be a Tailscale SSH server and serve HTTPS ([variants](https://tailscale.com/docs/concepts/macos-variants)).
3. With FileVault on, macOS can't log in automatically. Since macOS 26 on Apple silicon, the pre-boot screen accepts an SSH connection with Remote Login on, and the account password unlocks the disk ([Apple](https://support.apple.com/guide/security/sec8447f5049/web)). It's reachable only on the local network, and early releases needed Ethernet.

## Decision

- **FileVault stays on.** A business machine holds tokens and client code. Unplanned restarts are unlocked over SSH from the LAN, or through a jump host on the LAN when away (`launchpad unlock`). Planned restarts use `fdesetup authrestart` (`launchpad reboot`), which unlocks once without anyone at the keyboard.
- **Tailscale runs as the open-source daemon** (`brew install tailscale`, `sudo brew services start tailscale`) with node key expiry disabled. The GUI app isn't installed alongside it.
- **T3 Code runs as its own service** (`t3 up --lan`), paired from other devices. T3 Connect, the hosted relay, is off by default.
- **SSH is key-only.** Launchpad refuses to turn off passwords until `authorized_keys` has a key, and validates with `sshd -t`. The pre-boot unlock is separate and still uses the password.
- **No sleep; restart after power loss; wake on network.** macOS updates download automatically but install only when you choose, because an unattended restart would wait at the FileVault screen.

## Alternative considered

FileVault off with automatic login brings everything back unattended, but exposes the disk to anyone holding the machine.

## Open questions

Does an SSH pre-boot unlock land in a logged-in session (LaunchAgents running) or at the login window? If it's the login window, one Screen Sharing login is needed after an unplanned restart. Record the answer in the runbook after the first test.

gh, Claude Code and `xcodes` keep credentials in the login keychain. After a restart with no GUI login, an SSH session may find the keychain locked, so `git push` from SSH would fail even though T3, running in the GUI session, works. Test both on first hardware. If SSH-only use matters, `gh auth login --insecure-storage` keeps the GitHub token in a mode-600 file on the FileVault-encrypted disk instead.
