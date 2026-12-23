@AGENTS.local.md

# Agents

This repository holds TypeScript/TSX plugins for [Pi Roam](https://pi.dev/roam)
(`@earendil-works/pi-roam`), organized under `plugins/<name>/` as a multi-plugin workspace
(`workspaces` + `chord.plugins: ["plugins/*"]`).

## Tooling & Fast Feedback

- Install pinned tools, dependencies, and Git hooks with `task init`.
- Use `bun install --ignore-scripts` for dependency management, and `mise exec -- task <target>`
  (or `mise exec <tool> -- <cmd>`) for checks and tests. Plugin tests run on Node 26+ via
  `node:test` and Pi Roam's `/v1/testing/register` and `/v1/testing/page` hooks.
- Use the smallest verification loop that covers your change:

| Change                                        | Run                          |
| --------------------------------------------- | ---------------------------- |
| Before every commit (staged files only)       | `task check:staged`          |
| Plugin TypeScript, Biome, and manifest checks | `task check:code`            |
| One plugin's server tests (`*.test.ts`)       | `task test:server -- <name>` |
| One plugin's page tests (`*.test.tsx`)        | `task test:page -- <name>`   |
| Repository scripts or scaffold changes        | `task test:tooling`          |
| Shell scripts                                 | `task check:scripts`         |
| YAML or Markdown docs                         | `task check:format`          |
| Cross-cutting changes or final gate           | `task ci`                    |

- Format with `task fix`. Never run Prettier from a subdirectory (`.prettierignore` resolves
  relative to cwd).
- Use Conventional Commits (`type(scope): summary`); enforced by the `commit-msg` hook.

## Pi Roam Plugin Conventions

- Scaffold new plugins with `task plugin:new -- <folder> [--name <ns.name>] [--title <text>] [--description <text>]`.
- Each plugin under `plugins/<folder>/` is a Layout E workspace package with:
    - `plugin.json` (manifest: `name`, `version`, `title`, `description`, optional `icon`/`requires`/`default`)
    - `package.json` (`type: "module"`, `keywords: ["pi-roam-plugin"]`, `exports` exposing only `contract*.ts`, never `own*.ts`, `@earendil-works/pi-roam` in `peerDependencies` and `devDependencies` only, no `"private": true`)
    - `tsconfig.json` extending `@earendil-works/pi-roam/tsconfig.plugin.json`
    - `plugin.ts` declaring `export const <name>Plugin = plugin("<manifest-name>")`
    - `contract.ts` (and optional `contract.<facet>.ts`) for public APIs; `own.ts` / `own.<facet>.ts` for internal shared code
    - Facets by file name: `server.ts`, `worker.ts`, `web.tsx` (`export default defineFacet(...)`)
    - `messages.ts`, `README.md` (`# <title>` + summary paragraph), `CHANGELOG.md` (`## [<version>]`), and `test/`
- Never put `@earendil-works/pi-roam`, `react`, `react-dom`, `@earendil-works/elanor-*`, or
  other host packages in `dependencies` — the running Pi supplies them.
- Import Pi Roam only through `@earendil-works/pi-roam/v1*` entry points (`/v1`, `/v1/server`,
  `/v1/worker`, `/v1/web`, `/v1/testing`, `/v1/testing/page`, and built-in contracts `/v1/<plugin>`).
- Never use reserved `pi.*` or `earendil.*` plugin names; prefer single-word parts (hyphens
  become `_` in agent tool names).
- Keep Biome pinned to `@biomejs/biome` matching `@earendil-works/pi-roam/biome.plugin.json`.
- When running individual `node --test` files directly, prefix paths with `./` so Node does
  not misread `.tsx` paths as patterns.

## Backlog

- `backlog/` is this repository's native `bl` task queue (configured in `backlog.yaml`). Read
  and change tasks only through `mise exec backlog -- bl` (CLI or MCP); never edit task
  Markdown directly.
- Run `mise exec backlog -- bl instructions workflow` once per session before changing items.
- Pick and claim work in one step with one stable session:
  `mise exec backlog -- bl next --claim --start --session SESSION --json`.
- Record each criterion's verification with `mise exec backlog -- bl ac ID check N`, then
  complete with `mise exec backlog -- bl done ID --session SESSION`.
- This repository is public: never commit real hostnames, domains, tokens, or personal
  details. Use placeholders such as `roam.example.com`.

## Git & Worktrees

- Agent-created branches MUST use Worktrunk worktrees under `.worktrees/`; do not create
  branches in the primary checkout.
- Create one with `mise exec worktrunk -- wt switch --create <branch> --base main --no-cd --format=json`.
- Plain Git worktrees require running `mise exec -- task setup:worktree`.
- Use `gh` for GitHub operations. Do not push or open a pull request without explicit instruction.

## Scope

- Do not edit files outside the current task scope.
