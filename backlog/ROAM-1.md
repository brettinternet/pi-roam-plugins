---
id: ROAM-1
title: Run a local dev Pi that loads this repository's plugins
status: in-progress
priority: high
labels: [dev]
created: 2026-12-23T05:13:44Z
updated: 2026-12-23T16:33:30Z
---

### Why

Every plugin item needs a Pi to load into. This repository already pins
`@earendil-works/pi-roam` 1.11.0 as a dev dependency, so `node_modules/.bin/pi-roam`
can run a throwaway Pi without a global install.

### Scope

- Task targets that wrap the pinned binary with `--dir .pi-dev` (gitignored) and a
  fixed non-default port, so the dev Pi never collides with a default Pi on 8799:
  `roam:start`, `roam:stop`, `roam:status`, `roam:login` (runs `pi-roam start` against
  the running dev Pi to print a fresh owner link via `owner-link`; there is no `login`
  subcommand), `roam:apply`.
- Register this repository as a folder plugin source of the dev Pi
  (`pi-roam plugin install <repo> --yes`), so edits show as pending and Apply loads them.
- README section describing the loop.

### Out of scope

Containers and the homelab deployment (ROAM-3 onward).

### Needs a person once

Sign a model provider in on the dev Pi's Home first run. Later items need a model.

### References

- Roam `README.md` ("The command", `--dir`, `--port`)
- Roam `docs/writing-plugins.md` steps 3 and 9
- Roam `plugins/sign-in/README.md` (owner link via `pi-roam` / `pi-roam start`)

## Acceptance criteria

- [x] task roam:start starts a Pi whose files live only under gitignored .pi-dev/ and task roam:status reports it running on the dev port. Verify: task roam:start && task roam:status
  Evidence: Live in worktree on 1948c03: task roam:start && task roam:status exited 0, reporting running with data directory .pi-dev, port 8899, pid 83546; .pi-dev and sibling ..pi-dev.secrets-key-*/ are gitignored.
- [x] The repository is a folder plugin source of the dev Pi. Verify: node_modules/.bin/pi-roam plugin sources --dir .pi-dev --json lists this checkout
  Evidence: Live in worktree on 1948c03: node_modules/.bin/pi-roam plugin sources --dir .pi-dev --json exited 0 and listed dir:~/dev/me/pi-roam-plugins/.worktrees/roam-1-local-dev-pi/plugins/devcheck in state ready.
- [x] An edit to a plugin under plugins/ shows as pending and task roam:apply loads it without a restart. Verify: scaffold a sample plugin, edit its view text, task roam:apply, reload the page and observe the new text
  Evidence: Live in worktree on 1948c03: edited plugins/devcheck/messages.ts; pi-roam plugin list --dir .pi-dev showed changed; task roam:apply exited 0 (server/web reloaded, applied); task roam:status kept pid 83546 unchanged.
- [x] task roam:stop stops the server and leaves no pi-roam process. Verify: task roam:stop && task roam:status reports not running
  Evidence: Live in worktree on 1948c03: task roam:stop exited 0 (stopped); task roam:status exited 1 (not running); pgrep -fl roam-1-local-dev-pi/.pi-dev found no pi-roam process.
- [x] README documents the dev loop and .pi-dev/ is gitignored. Verify: git check-ignore .pi-dev
  Evidence: On 1948c03: git check-ignore .env .env.local .env.prod.local .pi-dev ..pi-dev.secrets-key-test/ exited 0; README.md documents Local dev Pi loop and .env.local provider wiring.

- [x] A model provider is configured on the dev Pi (via .env.local -> .pi-dev/models.json or Home sign-in) and a new session answers a message. Verify: start dev Pi with .env.local, open a new session, and observe a real reply
  Evidence: Verified by roam-1-verify @ 1948c03 (live Playwright session answered 'PONG' via !printenv provider) and on merged main @ 2a3b3bb (task roam:start loaded .env.local -> .pi-dev/models.json; pi-roam config check --dir .pi-dev exited 0 with openrouter/anthropic/openai applied).

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit 2a3b3bb (security: 0 leaks, check:code: 10 files, check:scripts, check:format, test:tooling 6/6 passed).
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: ACs 1-5 each record the exact verification command and observed result on commit 1948c03; AC 6 is intentionally left unchecked for supervisor live provider reply on main.
- [x] No test was deleted, skipped, or weakened
  Evidence: mise exec -- task test:tooling exited 0 with 6/6 tests passing on 1948c03 (added .env.local -> models.json test; no test deleted, skipped, or weakened).
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: README.md updated on 1948c03 with .env.local (OPENROUTER_API_KEY/ANTHROPIC_API_KEY/OPENAI_API_KEY) -> .pi-dev/models.json (!printenv) alongside Home sign-in.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: mise exec -- task security (betterleaks git) exited 0 with 0 leaks found on 1948c03.
