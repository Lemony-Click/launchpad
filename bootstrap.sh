#!/bin/sh
# Launchpad bootstrap: takes a bare Mac to a working `launchpad` command, then starts setup.
#
#   curl -fsSL https://raw.githubusercontent.com/Lemony-Click/launchpad/main/bootstrap.sh | sh
#
# Safe to run again: every step checks first. Environment:
#   LAUNCHPAD_REPO   Git URL to clone (default: the public repository)
#   LAUNCHPAD_HOME   where to keep it (default: ~/.local/share/launchpad)
#   LAUNCHPAD_REF    branch or tag to check out (default: main)
#   LAUNCHPAD_BIN_DIR  where the `launchpad` command goes (default: ~/.local/bin)
#   LAUNCHPAD_NO_SETUP=1  install only; don't start `launchpad setup`
set -eu

# Everything is inside main, so a truncated download can't run half a script,
# and nothing that reads stdin can swallow the rest of it under `curl | sh`.
main() {
	LAUNCHPAD_REPO="${LAUNCHPAD_REPO:-https://github.com/Lemony-Click/launchpad.git}"
	LAUNCHPAD_HOME="${LAUNCHPAD_HOME:-$HOME/.local/share/launchpad}"
	LAUNCHPAD_REF="${LAUNCHPAD_REF:-main}"
	BREW=/opt/homebrew/bin/brew
	BIN_DIR="${LAUNCHPAD_BIN_DIR:-$HOME/.local/bin}"

	if [ -t 1 ]; then BOLD=$(printf '\033[1m'); RED=$(printf '\033[31m'); RESET=$(printf '\033[0m'); else BOLD='' RED='' RESET=''; fi
	say() { printf '%s==>%s %s\n' "$BOLD" "$RESET" "$*"; }
	fail() {
		printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2
		exit 1
	}

	# When piped from curl, stdin is this script, so prompts must read the terminal instead.
	# Use the terminal's own device (/dev/ttys…), not /dev/tty: Bun can't watch /dev/tty
	# for input on macOS (kqueue returns EINVAL), and setup's prompts would crash.
	if [ -t 0 ]; then
		TTY=/dev/stdin
	else
		tty_name="$(ps -o tty= -p "$$" 2>/dev/null | tr -d ' ')"
		case "$tty_name" in
		'' | '?' | '??') TTY='' ;;
		*) if (: <"/dev/$tty_name") 2>/dev/null; then TTY="/dev/$tty_name"; else TTY=''; fi ;;
		esac
	fi

	[ "$(uname -s)" = Darwin ] || fail "Launchpad is for macOS."
	[ "$(uname -m)" = arm64 ] || fail "Launchpad supports Apple silicon Macs only."
	[ "$(id -u)" -ne 0 ] || fail "Run this as your own user, not root. It asks for sudo when needed."
	major="$(sw_vers -productVersion | cut -d. -f1)"
	[ "$major" -ge 26 ] || fail "macOS 26 or later is required (this is $(sw_vers -productVersion))."

	# Only the Command Line Tools and Homebrew installs need sudo; ask once, up front, if either is missing.
	if ! xcode-select --print-path >/dev/null 2>&1 || [ ! -x "$BREW" ]; then
		say "Launchpad needs administrator rights to install the Command Line Tools and Homebrew."
		[ -n "$TTY" ] || fail "No terminal to ask for your password. Run this in an interactive shell."
		# shellcheck disable=SC2024 # the redirect feeds the password prompt, on purpose
		sudo -v <"$TTY"
		# Keep the sudo ticket alive until this script exits.
		(while kill -0 "$$" 2>/dev/null; do
			sudo -n -v 2>/dev/null
			sleep 50
		done) &
	fi

	if ! xcode-select --print-path >/dev/null 2>&1; then
		say "Installing the Command Line Tools (no Apple ID needed)…"
		# softwareupdate lists the tools only while this marker exists; it works without a GUI.
		marker=/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress
		touch "$marker"
		label="$(softwareupdate --list 2>/dev/null | sed -n 's/^\* Label: \(Command Line Tools.*\)$/\1/p' | sort -V | tail -n 1)"
		if [ -n "$label" ]; then
			sudo softwareupdate --install "$label" --verbose
		fi
		rm -f "$marker"
		if ! xcode-select --print-path >/dev/null 2>&1; then
			xcode-select --install || true
			fail "Finish the Command Line Tools installer that just opened, then run this again."
		fi
	fi

	if [ ! -x "$BREW" ]; then
		say "Installing Homebrew…"
		NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
	fi
	eval "$("$BREW" shellenv)"
	export HOMEBREW_NO_ENV_HINTS=1
	# Re-running bootstrap must not upgrade tools that are already installed.
	export HOMEBREW_NO_INSTALL_UPGRADE=1

	say "Installing git, GitHub CLI and mise…"
	"$BREW" install --quiet git gh mise

	if [ -d "$LAUNCHPAD_HOME/.git" ]; then
		say "Updating Launchpad in ${LAUNCHPAD_HOME}…"
		git -C "$LAUNCHPAD_HOME" fetch --quiet origin "$LAUNCHPAD_REF"
		git -C "$LAUNCHPAD_HOME" checkout --quiet "$LAUNCHPAD_REF"
		git -C "$LAUNCHPAD_HOME" merge --quiet --ff-only FETCH_HEAD
	else
		say "Cloning Launchpad to ${LAUNCHPAD_HOME}…"
		mkdir -p "$(dirname "$LAUNCHPAD_HOME")"
		git clone --quiet --branch "$LAUNCHPAD_REF" "$LAUNCHPAD_REPO" "$LAUNCHPAD_HOME"
	fi

	say "Installing Launchpad's runtime (Bun, pinned in its mise.toml)…"
	mise trust --quiet "$LAUNCHPAD_HOME/mise.toml"
	mise install --quiet --cd "$LAUNCHPAD_HOME"
	mise exec --cd "$LAUNCHPAD_HOME" -- bun install --frozen-lockfile --silent

	mkdir -p "$BIN_DIR"
	# Record where Launchpad lives, single-quoted, so later shells find it without the environment.
	home_quoted="'$(printf '%s' "$LAUNCHPAD_HOME" | sed "s/'/'\\\\''/g")'"
	# shellcheck disable=SC2016 # these lines are written literally into the launcher
	{
		printf '#!/bin/sh\n'
		printf "# Installed by Launchpad's bootstrap.sh. Runs Launchpad on the Bun version its repository pins.\n"
		printf 'default_home=%s\n' "$home_quoted"
		printf '%s\n' 'LAUNCHPAD_HOME="${LAUNCHPAD_HOME:-$default_home}"'
		printf '%s\n' 'exec /opt/homebrew/bin/mise exec --cd "$LAUNCHPAD_HOME" -- bun --cwd "$PWD" "$LAUNCHPAD_HOME/src/cli.ts" "$@"'
	} >"$BIN_DIR/launchpad"
	chmod 755 "$BIN_DIR/launchpad"
	say "Installed $BIN_DIR/launchpad."

	if [ "${LAUNCHPAD_NO_SETUP:-}" = 1 ] || [ -z "$TTY" ]; then
		say "Done. In an interactive terminal, run: $BIN_DIR/launchpad setup"
		exit 0
	fi
	say "Starting setup…"
	exec "$BIN_DIR/launchpad" setup <"$TTY"
}

main "$@"
