# 3. Accounts and secrets on an agent machine

Date: 2026-12-02. Status: accepted.

## Context

Coding agents on these machines run with broad permissions over the user's files and shell. Anything the account can reach, an agent can reach.

## Decision

- **No iCloud sign-in on agent hosts.** One local admin account. The Apple developer account is used only where it's needed: Xcode → Settings → Accounts for signing, and `xcodes` for downloads. iCloud Drive, Keychain, Photos and Messages stay off the machine. The trade-off is no Find My.
- **One SSH key per machine**, generated on the machine without a passphrase so agents can sign commits unattended. It's registered on GitHub as a signing key with the machine's name, and it never leaves the machine. Rebuilding a machine means removing its old key from GitHub.
- **GitHub over HTTPS** through `gh auth` and its credential helper, signed in with the device code flow, which works over SSH.
- **Claude Code and Codex** sign in with device or URL flows. Launchpad never sees or stores their tokens.
- **The private profile** holds no secrets either: identity, machine names and project names only.

## Consequences

Losing a machine means revoking its GitHub key and token and signing it out of Claude, Codex, Tailscale and T3. Nothing else is tied to it.
