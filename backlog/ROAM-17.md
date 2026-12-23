---
id: ROAM-17
title: Carry port forwards without Radius for shareable demo links
status: draft
labels: [multiplayer]
blocked_by: [ROAM-13, ROAM-14]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T05:17:34Z
---

### Why

Roam's port forwards give a program on a machine's port an address of its own,
private or public. That is what makes "the agent built an app, here is the link"
demos work. The built-in carriers are Radius only: This device and Radius machines.
A self-hosted Pi has none, and an SSH host cannot forward at all.

### Sketch

A plugin that contributes a forward carrier (`pi.ports.carriers`) for the sandbox
machine, serving each forward at a subdomain of a wildcard name on my own proxy, with
the owner-only and public modes Roam's forwards expect.

### Status

Draft. Only worth refining if ROAM-13 shows the demos are poorer without it. Open
questions: whether the carrier registry is part of the plugin API or internal to
`pi.ports`, and how owner-only access is authenticated on a separate origin.

### References

- Roam `plugins/ports/README.md`, `plugins/radius/README.md` (its carriers)

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
