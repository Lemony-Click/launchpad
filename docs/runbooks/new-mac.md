# Set up a new (or wiped) Mac

Target: under two hours from the box, mostly Xcode's download. Commands marked _laptop_ run on another computer; everything else runs on the new Mac, over SSH after step 2.

## 1. At the Mac, with a monitor and keyboard (about 15 minutes)

Setup Assistant can't be done remotely.

1. Connect Ethernet. Wi-Fi works for most things, but pre-boot SSH unlock has been reliable only over Ethernet.
2. Language, region, and **skip** Apple Account sign-in.
3. Create the local admin account. Use the same short username as on your other Macs, so SSH and the profile line up.
4. FileVault: turn it on. Choose a **local recovery key** (not iCloud) and save it in your password manager.
5. System Settings → General → Sharing:
   - Remote Login: on, for your account only.
   - Screen Sharing: on, for your account only.
6. Note the Mac's IP address (System Settings → Network). Give it a DHCP reservation on your router.

## 2. Hand off to SSH

_laptop_: copy your key, then connect:

```sh
ssh-copy-id you@<mac-ip>
ssh you@<mac-ip>
```

From now on, the monitor and keyboard are optional.

## 3. Bootstrap and setup

_laptop_: run the bootstrap over SSH. Keep `-t`: setup asks questions and needs a terminal.

```sh
ssh -t you@<mac-ip> 'curl -fsSL https://raw.githubusercontent.com/Lemony-Click/launchpad/main/bootstrap.sh | sh'
```

`launchpad setup` then:

1. Signs in to GitHub (device code: open the link on any device). Over SSH the keychain is unavailable, so `gh` keeps its token in `~/.config/gh/hosts.yml` (mode 600, on the FileVault-encrypted disk).
2. Clones your profile, or creates it as a private repository. For a new profile it asks for your commit name and email and a machine **prefix**: enter only the prefix, such as `mac-`, not a full name.
3. Asks which machine this is and suggests the next free name, for example `mac-02`. For a new machine it asks:
   - its role;
   - which modules it gets;
   - for a headless Mac, its LAN address and an optional jump host, so `launchpad unlock` works from anywhere.
4. Shows the plan and applies it. Expect these prompts:
   - your password for sudo, once;
   - Tailscale: open the printed URL to add the machine;
   - Xcode: your Apple developer account and a 2FA code, then a long download;
   - Claude Code and Codex: device or URL sign-ins.

If anything is interrupted or a step fails, run `ssh -t you@<mac-ip> launchpad apply` again; it picks up where it stopped. A mistake in the profile is fixed by editing `profile.toml` in the profile repository and pushing.

## 4. Finish by hand

`launchpad doctor` lists what's left. Usually:

- Tailscale admin console: disable key expiry for the machine.
- T3: pair your laptop and phone. Run `ssh -t you@<mac-ip> t3 pair` and open the link or QR code on each device. `t3 pair --tailscale` gives an HTTPS link instead, but needs HTTPS certificates turned on for the tailnet (Tailscale admin console → DNS). That publishes certificate names in public certificate-transparency logs.

## 5. Prove it

1. `launchpad doctor` exits 0.
2. `launchpad reboot`: the Mac comes back by itself; SSH, Tailscale and T3 reconnect.
3. Unplanned restart: `sudo shutdown -r now`, then from the laptop `launchpad unlock <machine>`. Record whether T3 came back without a Screen Sharing login (see [decision 2](../decisions/0002-headless-remote-access.md#open-question)).
4. Power: pull the plug, restore it, and confirm the Mac starts and waits for unlock.
5. Disconnect the monitor and keyboard.
