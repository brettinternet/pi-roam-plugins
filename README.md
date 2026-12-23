# Pi Roam Plugins

Plugins for [Pi Roam](https://pi.dev/roam) (`@earendil-works/pi-roam`), structured as a
multi-plugin workspace (`chord.plugins: ["plugins/*"]`) so every plugin can be developed
together, installed as a repository, or published individually to npm.

## Plugins

| Plugin       | What it does                                                  |
| ------------ | ------------------------------------------------------------- |
| _(none yet)_ | Run `task plugin:new -- <name>` to scaffold the first plugin. |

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
secrets, backup/restore drill, and healthcheck.

## Fast feedback & checks

```sh
task check:staged            # Staged files only (Biome, Prettier, ShellCheck, Betterleaks)
task check:code              # TypeScript, Biome (Pi Roam preset), and pi-roam plugin check
task check:scripts           # ShellCheck on shell scripts
task check:format            # Prettier on YAML and Markdown
task security                # Betterleaks secret scan across Git history
task test:server -- <name>   # Node 26 server tests (kindServer + /v1/testing/register)
task test:page -- <name>     # Page stand-in tests (jsdom + React + /v1/testing/page)
task test:tooling            # Commit-hook and scaffold end-to-end tests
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
