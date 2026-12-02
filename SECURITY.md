# Security policy

Launchpad runs with administrator rights and changes system settings, so security reports are welcome and taken seriously.

## Reporting a vulnerability

Please report vulnerabilities privately through [GitHub's private vulnerability reporting](https://github.com/Lemony-Click/launchpad/security/advisories/new), not in a public issue. Include the affected version or commit, the steps to reproduce, and the impact you expect.

You'll get an acknowledgement within a few business days. A fix, or a plan for one, follows once the issue is confirmed.

## Scope

In scope: `bootstrap.sh`, the `launchpad` CLI and the configuration it writes. That includes SSH and sshd settings, launchd services, file permissions and how credentials are handled.

Out of scope: the third-party tools Launchpad installs, such as Homebrew, Tailscale, T3 Code and the coding agents. Report those to their maintainers.
