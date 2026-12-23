---
id: ROAM-18
title: Gate write and egress tools behind content-bound approvals
status: draft
labels: [assistant]
blocked_by: [ROAM-6]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T05:17:34Z
---

### Why

Roam has no approval tiers. Once the assistant holds MCP tools that write or send
(calendar changes, messages), a proactive run could act on untrusted event text with
nobody asked. The existing agent prevents this with content-bound, single-use
approvals. This item is the equivalent, if the trial reaches the point of needing it.

### Sketch

A `beforeTool` gate on configured tools that parks the call, raises a request to the
owner (it shows under the call and in the Inbox), and lets the call run only for the
exact arguments shown: bound to `SHA-256(tool_name || 0x00 || JCS(args))`, consumed
once, re-checked after every wake.

### Status

Draft. Not needed while the assistant's tools are read-only. Promote before giving it
any write or egress tool.

### References

- Roam `docs/recipes.md`: "I want a person to approve an agent's tool call"
  (`docs/recipes/rc-approvals/`)
- Roam `docs/harness.md` ("Hooks while held", footguns on keying by arguments)

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
