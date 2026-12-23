---
id: ROAM-11
title: Deliver a morning briefing from an MCP source end to end
status: todo
labels: [assistant]
blocked_by: [ROAM-7, ROAM-9, ROAM-10]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T06:27:49Z
---

### Why

This is the end-to-end proof that the pieces compose: a scheduled run pulls from a
real source through MCP, uses memory, and reaches my phone.

### Scope

- Connect one existing MCP server (for example `../agent/`'s Host MCP Bridge exposing
  calendar/reminders/notes, or a homelab status MCP server) through Roam's `pi.mcp`
  plugin, declared in `mcp.json`.
- A "Morning briefing" schedule (ROAM-7) whose prompt tells the assistant to gather
  from that server's tools and write a short briefing.
- The doorbell (ROAM-9) fires when it is ready.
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

- [ ] mcp.json declares the server and the Assistant session Settings list it as connected with its tools. Verify: open the session Settings on the dev Pi
- [ ] The briefing schedule fires at its set time and the transcript shows calls to the MCP server tools followed by a briefing. Verify: set the schedule two minutes ahead and read the transcript
- [ ] The phone gets the doorbell within a minute of the briefing finishing. Verify: observe the notification time against the answer time
- [ ] docs/assistant.md documents adding a source, a schedule and a rule, with the briefing as the worked example. Verify: a second schedule added by following it fires

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
