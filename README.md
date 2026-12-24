# Pi Roam Plugins

Plugins for [Pi Roam](https://pi.dev/roam) (`@earendil-works/pi-roam`), structured as a
multi-plugin workspace (`chord.plugins: ["plugins/*"]`) so every plugin can be developed
together, installed as a repository, or published individually to npm.

## Plugins

| Plugin                                     | What it does                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| [`assistant`](plugins/assistant/README.md) | Seeds a private personal Assistant place and session with a persona and no shell.   |
| [`memory`](plugins/memory/README.md)       | Curated long-term core memory and searchable dated recall notes for Pi Roam agents. |

## Quick start

Install [mise](https://mise.jdx.dev/), then initialize the pinned toolchain (Node 26.15.1+,
Bun, Prettier, ShellCheck, Betterleaks, Lefthook, Task, Worktrunk), workspace dependencies,
and Git hooks:

```sh
mise trust
mise install
mise exec -- task init
mise exec -- task ci
```

## Create a plugin

Scaffold a new workspace plugin under `plugins/<folder>/` with a `plugin.json`, `plugin.ts`,
`contract.ts`, `messages.ts`, `server.ts`, `web.tsx`, and server + page stand-in tests:

```sh
task plugin:new -- bookmarks --title "Bookmarks" --description "Save links in a workspace."
bun install --ignore-scripts
task check
task test:server -- bookmarks
task test:page -- bookmarks
```

Each plugin lives in `plugins/<folder>/` with its own `package.json` (Layout E), so it
matches its own `plugin.json` version/description, exports only its `contract*.ts` files,
and can declare its own non-host dependencies or publish independently.

## Local dev Pi

Run a throwaway Pi Roam instance backed by the repository's pinned `@earendil-works/pi-roam`
binary. All state lives under gitignored `.pi-dev/` on port `8899` (never colliding with a
default Pi on `8799`; override with `ROAM_DEV_DIR` / `ROAM_DEV_PORT`):

```sh
task roam:start    # Start the dev Pi, print an owner link, and register plugins/<name>/ sources
task roam:status   # Check port, pid, supervisor, and version
task roam:login    # Print a fresh one-time owner sign-in link for the running dev Pi
task roam:apply    # Register new plugins/<name>/ folders and hot-reload pending edits
task roam:stop     # Stop the dev Pi and its workers
```

1. Run `task roam:start` and open the printed owner link in your browser.
2. Configure a model provider either by signing in on **Home** on first run, or by placing
   `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` in gitignored `.env.local`
   (or `.env` / your shell environment). On `roam:start`, `scripts/dev-pi.ts` loads `.env` and
   `.env.local` without overriding existing environment variables and writes
   `.pi-dev/models.json` (`0600`) using `"apiKey": "!printenv <VAR>"` so literal secrets are
   never stored on disk.
3. Scaffold or edit a plugin under `plugins/<name>/`, then run `task roam:apply` and reload
   the page to see the change without restarting the server.

> Note: Pi Roam verifies that `.pi-dev/` and every ancestor directory above it are owned by
> you (or `root`) and not group- or world-writable (`chmod 755` any `0777` parent directory
> if startup refuses `.pi-dev/pi.json`).

## Install in Pi Roam

Load this local repository into a running Pi Roam instance (edits are watched; run
`pi-roam apply` or click **Apply** on the Plugins page after changes):

```sh
pi-roam plugin install /path/to/pi-roam-plugins
```

Or from GitHub / npm once published:

```sh
pi-roam plugin install git:github.com/brettinternet/pi-roam-plugins
pi-roam plugin install npm:@brettinternet/pi-roam-<name>
```

## Deploy

Build and run a hardened headless Pi Roam container image with `deploy/Dockerfile` and
reproducible file-based configuration in `deploy/config/`. See [docs/deploy.md](docs/deploy.md)
for the install route, hardening flags, `--read-only` mounts, plugin rollout, model provider
secrets, backup/restore drill, healthcheck, and the credential-free sandbox machine that runs
agents' shells over SSH.

## Fast feedback & checks

```sh
task check:staged            # Staged files only (Biome, Prettier, ShellCheck, Betterleaks)
task check:code              # TypeScript, Biome (Pi Roam preset), and pi-roam plugin check
task check:scripts           # ShellCheck on shell scripts
task check:format            # Prettier on YAML and Markdown
task security                # Betterleaks secret scan across Git history
task test:server -- <name>   # Node 26 server tests (kindServer + /v1/testing/register)
task test:page -- <name>     # Page stand-in tests (jsdom + React + /v1/testing/page)
task test:tooling            # Commit-hook, scaffold, and dev-Pi end-to-end tests
task roam:start              # Start local dev Pi (.pi-dev/, port 8899)
task roam:apply              # Register new plugins and hot-reload pending edits
task roam:stop               # Stop local dev Pi
task fix                     # Auto-format Biome + Prettier
task ci                      # Full local & CI gate (security + check + test)
```

Commits follow [Conventional Commits](https://www.conventionalcommits.org/) and are checked
by `scripts/check-commit-message` via Lefthook's `commit-msg` hook.

## Parallel worktrees

```sh
mise exec worktrunk -- wt switch --create feat-bookmarks --base main --no-cd --format=json
```

`.config/wt.toml` trusts and installs pinned mise tools, copies `node_modules` via CoW
(`.worktreeinclude`), and runs `task setup:worktree` before handing off the checkout.

## License

MIT. See [LICENSE](LICENSE).
