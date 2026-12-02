# Launchpad profile

The private half of [Launchpad](https://github.com/Lemony-Click/launchpad): identity, machines and projects.

- `profile.toml`: settings for every machine, with per-machine overrides under `[machines.<name>]`.
- `projects.txt`: the repositories each machine clones into `~/Developer/<owner>/<repo>`.

Change either file here or with `launchpad projects add|remove`, then run `launchpad apply` (or `launchpad projects sync`) on each machine.
