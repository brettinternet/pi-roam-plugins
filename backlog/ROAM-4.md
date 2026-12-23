---
id: ROAM-4
title: Configure the Pi from files (plugins, model provider, Radius off)
status: in-progress
labels: [deploy]
blocked_by: [ROAM-3]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T07:50:57Z
---

### Why

A homelab deployment should be reproducible from files, not from clicks. Roam reads
`pi.json`, `mcp.json` and `models.json` from the Pi's config folder
(`$XDG_CONFIG_HOME/pi/server/default/` on Linux) and from device policy (`/etc/pi/` on
Linux), and resolves provider keys via `"$NAME"` (login shell) or `"!command"` (server
environment).

### Scope

- `deploy/config/pi.json` example: `port`, the `plugins` section (`sources` naming
  this repository, `off` containing `pi.radius` so Radius remote access/sync/models
  stay off), and `kinds` defaults/locks: configure `kinds["pi.backup.backup"]` with a
  local `folder` target on `This device` pointing at a mounted backup volume so backups
  work without Radius (`pi.backup` is base-locked always-on; `pi.json` has no `host`
  field).
- How this repository's plugins reach the container: a pinned git source or a
  bind-mounted folder source. Pick one and record why. A git source installs at start
  and needs the network on first start; a folder source needs `node_modules` installed
  by us, since Roam never runs npm in a plugin folder.
- A model provider declared in `models.json` with its key as a `"!command"` reference
  (for example `"!cat /run/secrets/provider_api_key"` or `"!printenv PROVIDER_API_KEY"`),
  which runs with the server's environment. Do not rely on `"$NAME"` in a headless
  container: `pi.shell-env` spawns a login shell with a minimal environment and ignores
  variables exported to the container process.
- `pi-roam config check` as the validation step, plus a `pi-roam restore --from` drill
  into a fresh data volume documented in `docs/deploy.md`.

### Constraints

- Tracked examples use placeholders only (`roam.example.com`, `/run/secrets/provider_api_key`).
- Roam never writes to the config folder; mount it read-only (with owner/root permissions
  and no group/other write bits).
- Backup folder must live outside Pi's own data directory (`plugins/backup/README.md`).

### References

- Roam `README.md` ("Config files")
- Roam `docs/writing-plugins.md` step 5, `schemas/pi-roam.schema.json`
- Roam `plugins/providers/README.md` (`models.json`, key forms)
- Roam `plugins/shell-env/README.md` (why `"$NAME"` does not read container env)
- Roam `plugins/radius/README.md`, `plugins/backup/README.md` (local `folder` target, `pi-roam restore --from`)

## Acceptance criteria

- [x] A container started with only deploy/config mounted read-only (via XDG_CONFIG_HOME or /etc/pi) and its secret wired comes up with this repository's plugins loaded. Verify: docker exec CONTAINER pi-roam plugin list --json lists a plugin from this repository as on
  Evidence: Verified on commit d4a9fd3: started pi-roam:dev with --read-only, deploy/config mounted at /config/pi/server/default:ro, scaffolded repo plugin checkout at /plugins:ro, and secret at /run/secrets/provider_api_key:ro; docker exec roam4-probe pi-roam plugin list --json listed brettinternet.sample with origin='yours', switch.on=true, state='loaded'.
- [x] The config validates. Verify: docker exec CONTAINER pi-roam config check exits 0
  Evidence: Verified on commit d4a9fd3: docker exec roam4-probe pi-roam config check exited 0 with all entries applied (/port 8799, /kinds/pi.backup.backup/value & lock, /plugins/sources /plugins, /plugins/updateChecks false, /plugins/off/0 pi.radius, and models.json /providers/anthropic).
- [x] A model provider declared in models.json answers in a new session with its key resolved via !command (secret file or container env), and the key value appears in no tracked file and no log. Verify: send a message and get an answer; rg for the key value in the repository and the server log prints nothing
  Evidence: Verified on commit d4a9fd3: ran local OpenAI-compatible SSE server requiring exact Bearer token matching /run/secrets/provider_api_key resolved via '!cat /run/secrets/provider_api_key' in models.json; opened new session in Playwright, sent 'ping', received 'Hello from verified !command provider!'; rg on repo, docker logs, and /data/state exited 1 (0 matches).
- [x] After a fresh start pi.radius is off (or locked with remote: false) and pi.backup has no Radius target. Verify: Home shows Only on this device before a host name is added, and pi-roam plugin list shows pi.radius off (or pi-roam config check shows the lock active)
  Evidence: Verified on commit d4a9fd3: docker exec roam4-probe pi-roam plugin list --json reported pi.radius with state='off', switch.kind='locked', switch.on=false (set in pi.json); Global Settings had no Radius thing and Backup showed locked '/backup · This device' (no Radius target); Public address had no host name set (PublicBase null).
- [x] docs/deploy.md explains the plugin source choice (pinned git source or mounted folder) and how to roll out a plugin change. Verify: follow it to roll out a one-line change
  Evidence: Verified on commit d4a9fd3: docs/deploy.md documents the bind-mounted folder source (/plugins:ro) rationale vs git source and rollout steps; edited sample plugin.json title 'Sample' -> 'Sample v2', ran docker exec roam4-e2e pi-roam apply ('server reloaded', 'web reloaded', 'applied'), and pi-roam plugin list --json showed title 'Sample v2' without restart.

- [x] Local folder backup runs and restores cleanly into a fresh data directory. Verify: create a session, confirm backup uploads to the mounted backup folder, then run pi-roam restore --from on a fresh volume and observe the session restored
  Evidence: Verified on commit d4a9fd3: created session 'ping' (01a2a1d3-ee1c-7559-ae87-814682d98e94), confirmed Backup UI showed 'Backed up: 1' and /backup contained both server-* and session dir; ran one-shot 'pi-roam restore --from /backup && pi-roam stop' against fresh volume roam4-e2e-data-restored; started new container against it and observed session 'ping' with full transcript restored in Playwright.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit 7b96d11 (security: 0 leaks, check:code: 8 files, check:scripts, check:format, test:tooling 4/4 passed).
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: All 6 acceptance criteria checked with concrete verification commands and results on commit d4a9fd3.
- [x] No test was deleted, skipped, or weakened
  Evidence: mise exec -- task test:tooling passed 4/4 tests; no test was deleted, skipped, or weakened.
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: docs/deploy.md and README.md updated in commit d4a9fd3 with deploy/config/, !command secrets, bind-mounted plugin source rationale & rollout, --read-only /home/node tmpfs, and pi-roam restore --from drill.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: mise exec -- task security (betterleaks git) exited 0 with 0 leaks found; deploy/config/ uses placeholders only (/run/secrets/provider_api_key, /plugins, /backup).
