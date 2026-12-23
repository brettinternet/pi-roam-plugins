---
id: ROAM-16
title: Build a dedicated chat app for quick sessions
status: draft
labels: [chat]
blocked_by: [ROAM-12]
created: 2026-12-23T05:17:34Z
updated: 2026-12-23T05:17:34Z
---

### Why

Only worth building if ROAM-12 shows the built-in Coding app is a poor fit for quick
chats on a phone.

### Sketch

A `plugins/chat` app (`appView`): opens straight to a composer that starts a new
session in the Chat place on first send, a list of recent chats, and automatic
archiving of chats idle for a configurable number of days.

### Status

Draft. Refine after ROAM-12 records its decision here. Do not start before then.

### References

- Roam `docs/apps.md`, `docs/recipes.md`: "I want an app", "I want a workspace kind"
- Roam `docs/ui-extension-points.md`

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
