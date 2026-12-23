---
id: ROAM-11
title: Deliver a morning briefing from an MCP source end to end
status: in-progress
labels: [assistant]
blocked_by: [ROAM-7, ROAM-10]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T21:15:20Z
---

### Why

This is the end-to-end proof that the pieces compose: a scheduled run pulls from a
real source through MCP, uses memory, and delivers a briefing into the Assistant
session.

### Scope

- Connect one existing MCP server (for example `../agent/`'s Host MCP Bridge exposing
  calendar/reminders/notes, or a homelab status MCP server) through Roam's `pi.mcp`
  plugin, declared in `mcp.json`.
- A "Morning briefing" schedule (ROAM-7) whose prompt tells the assistant to gather
  from that server's tools and write a short briefing.
- Optional phone doorbell (ROAM-9, deferred) is out of scope for now and can be wired
  in later without changing the briefing schedule.
- `docs/assistant.md`: how to add a source, a schedule and a rule, with this briefing
  as the worked example.

### Constraints

- Pi Roam 1.11.0's `mcp.json` supports only `url`, or `command`/`args`/`cwd` (run on
  This device); `headers`, `oauth`, `env` and `${NAME}` expansion are not supported
  in `mcp.json` yet (`plugins/mcp/README.md`). For a bearer-authenticated HTTP MCP
  server (such as Host MCP Bridge), either use OAuth sign-in in Settings, run a local
  stdio wrapper on This device, or place a tiny auth-injecting loopback reverse proxy
  sidecar in `deploy/compose.example.yaml` so `mcp.json` points at
  `http://127.0.0.1:<port>/mcp` without leaking tokens into `mcp.json`.

### Notes

Mostly configuration and verification. Any code gap found here goes back to the item
that owns it rather than being patched around.

### References

- Roam `plugins/mcp/README.md` (`mcp.json`, where servers run, tool naming, unsupported fields)

## Acceptance criteria

- [x] mcp.json declares the server and the Assistant session Settings list it as connected with its tools. Verify: open the session Settings on the dev Pi
  Evidence: @55736c9 live dev Pi (ROAM_DEV_DIR=.pi-dev-roam-11 ROAM_DEV_PORT=8911): .pi-dev-roam-11/mcp.json declares stdio server 'host' (host MCP bridge, --connect-socket); 'pi-roam config check --dir .pi-dev-roam-11' -> /mcpServers/host applied; Assistant session Settings (Playwright) lists 'host (from Global)' as 'MCP server · Connected · 33 tools', Tools dialog lists host_time, calendar_agenda, reminders_list, etc. (bl in this env has no '-- COMMAND' support; browser check cannot be a command)
- [x] The briefing schedule fires at its set time and the transcript shows calls to the MCP server tools followed by a briefing. Verify: set the schedule two minutes ahead and read the transcript
  Evidence: @55736c9 live dev Pi: made 'Morning briefing' via Assistant place Settings > New here > Schedule (new make form), cron '15 13 * * *' America/Denver at 13:11; at 13:15 the session transcript showed the Schedule input, a run 'Ran 6 scripts' calling mcp__host__host_time, mcp__host__calendar_agenda, mcp__host__reminders_list (bridge-side reminders timeout, reported by the assistant) and brettinternet__memory__memory search, followed by a dated briefing (events, reminders, memory, what needs attention first)
- [x] docs/assistant.md documents adding a source, a schedule and a rule, with the briefing as the worked example. Verify: a second schedule added by following it fires
  Evidence: @55736c9 docs/assistant.md 'Worked example: a morning briefing' covers 1) source (mcp.json MCP server), 2) schedule (Morning briefing), 3) rule (monitor low -> Digest + Overnight digest flush schedule). Followed it on the live dev Pi: created Event source monitor + token, added rule monitor/low/Digest, curl low event -> {action:digest}, added second schedule 'Overnight digest' (cron 20 13, Flush on) via New here > Schedule; at 13:20 it fired: transcript shows 'Event digest' input with the external_event block and the assistant's summary. task test:page -- assistant 6/6, task test:server -- assistant 21 pass/1 browser-gated skip, tsc + biome + pi-roam plugin check clean, prettier clean, task security no leaks

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit edb4f0b (security: 0 leaks; check:code: 50 files clean, no findings; check:scripts + check:format clean; test:server 27 pass / 1 browser-gated skip / 0 fail; test:page 7/7 pass; test:tooling 6/6 pass); independent Verify: PASS @ 55736c9
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: AC1-3 evidence names commit 55736c9, the verification performed (pi-roam config check, Playwright Settings/transcript reads, curl to /events) and observed results
- [x] No test was deleted, skipped, or weakened
  Evidence: No test files touched in 55736c9; task test:page -- assistant 6/6 pass, task test:server -- assistant 21 pass + 1 pre-existing browser-gated skip (hotSwapProbe)
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: 55736c9 updates docs/assistant.md (worked example: source/schedule/rule) and plugins/assistant/README.md (New here > Schedule make form) alongside the new ScheduleMake form
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: task security (betterleaks git) no leaks; docs use placeholders (/home/example, mcp@host.example.com, mcp.example.com); dev Pi mcp.json with real paths lives only in untracked .pi-dev-roam-11/
