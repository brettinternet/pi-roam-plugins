---
id: ROAM-10
title: Give agents curated long-term memory
status: in-progress
labels: [assistant]
blocked_by: [ROAM-2]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T17:58:21Z
---

### Why

A personal assistant has to remember across sessions: who I am, preferences, ongoing
projects. Roam gives agents transcript search (`pi.context`, `pi.search`) but no
curated long-term memory.

### Scope

- Scaffold `plugins/memory` as its own plugin, so it can also apply to ephemeral chat
  sessions (ROAM-12), not only the Assistant.
- **Core memory:** a small set of owner-visible, owner-editable Markdown notes
  (profile, preferences, projects, people, notifications) rendered into the prompt as
  one section with a hard character budget. The text changes only when a note does.
  Expose `read_core` and `update_core` agent tools (gated to places where the memory
  thing permits agent core edits, e.g. the private Assistant place) so the assistant
  can update preferences or notification rules when asked.
- **Recall:** `save`, `search`, `read`, and `forget` tools over dated notes in the
  plugin store. Each saved note records `provenance` (`user_stated`,
  `external_observed`, or `inferred`) and optional `supersedesId` so outdated facts
  stop surfacing in default search results without silent overwrites.
- Keep authoritative core and recall notes in Chord tables/documents (automatically
  covered by `pi.backup`); treat any sidecar `node:sqlite` FTS5 index (like
  `pi.search`'s `server/search.sqlite`) as rebuildable derived data outside backups.
- Memory is a thing at a place, so it applies there and below and can be disabled
  for a place. A guest in a shared session must not get the owner's memory.

### Depends on findings

ROAM-2 question 4 decides whether search uses a derived `node:sqlite` FTS5 index or a
scan over Chord tables.

### Out of scope

Automatic memory hygiene (`memory_hygiene_propose`/`apply`), temporal `asOf` queries,
embeddings.

### Tests worth having

- The prompt section never exceeds its budget and is byte-identical across requests
  when no note changed. Failure caught: silent prompt-cache misses and context bloat.
- A session at a place where memory is disabled, or one a guest holds without Read,
  gets neither the section nor the tools. Failure caught: private memory leaking into
  a shared session.
- A superseded or forgotten note is excluded from default search, and provenance is
  preserved verbatim on read/search so untrusted `external_observed` facts are not
  confused with `user_stated` facts.

Once a version has run on the deployed Pi, any change to stored data needs a version,
a migration and a test that opens the old store (`docs/data.md`).

### References

- Roam `docs/recipes.md`: "I want to put text in the agent's prompt", "I want an
  agent tool for my kind", "I want to change a kind after it shipped"
- Roam `docs/data.md`, `plugins/markdown-documents/` (the model kind), `plugins/search/README.md`

## Acceptance criteria

- [x] The memory prompt section never exceeds its character budget and is byte-identical across two requests when no note changed. Verify: task test:server -- memory
  Evidence: mise exec -- task test:server -- memory passed (6/6): renderMemoryPrompt and agent harness integration verified memory prompt section stays <= configured budget (including <memory> wrapper) and is byte-identical across two requests when no note changed.
- [x] A session at a place where memory is disabled, or held by someone without Read on it, gets neither the section nor the tools. Verify: task test:server -- memory
  Evidence: mise exec -- task test:server -- memory passed (6/6): disabled override Memory thing and session without Read on Memory thing both received neither the memory prompt section nor any brettinternet__memory__memory__* tools; kindServer also verified guest without Read is refused.
- [x] A saved note is found by search and returned whole by read. Verify: task test:server -- memory
  Evidence: mise exec -- task test:server -- memory passed (6/6): saved recall notes are indexed in derived FTS5 (memory-fts.sqlite) and authoritative Chord table (recall-notes), found by search, and returned whole by read (both via kindServer and agent code-mode tools).
- [x] The owner reads and edits the core notes on the page, and the next request carries the edit. Verify: task test:page -- memory, then on the dev Pi edit a note and ask the assistant what it says
  Evidence: mise exec -- task test:page -- memory passed (1/1): owner reads/edits core notes and settings, Viewer is read-only, revoked Read hides view. Live dev Pi (ROAM_DEV_PORT=8910 ROAM_DEV_DIR=.pi-dev-roam-10) verified: created Memory in Global, edited Profile to 'My code name is Cobalt Falcon.', saved, opened a session, asked for code name, and assistant replied 'Cobalt Falcon'.
- [x] Memory carries across sessions. Verify: on the dev Pi state a preference in one session, ask the assistant to remember it, start a new session and see the preference applied
  Evidence: Live dev Pi (ROAM_DEV_PORT=8910 ROAM_DEV_DIR=.pi-dev-roam-10) verified: in Session 1 asked assistant to remember preference '[METRIC]' prefix and Celsius temperatures (assistant ran memory tool and saved), started brand-new Session 2, asked 'What is a comfortable room temperature?', and assistant replied '[METRIC] A comfortable room temperature is generally around 20–22 °C...'.

- [x] Saved notes preserve provenance (user_stated, external_observed, inferred), superseded or forgotten notes are excluded from default search, and update_core updates a core note when permitted while refusing places where core edits are disabled. Verify: task test:server -- memory
  Evidence: mise exec -- task test:server -- memory passed (6/6): provenance (user_stated, external_observed, inferred) preserved verbatim on search/read; superseded (supersedesId) and forgotten notes excluded from default search while readable by id; update_core updates core notes when allowCoreEdits=true and refuses when allowCoreEdits=false.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on main @ e8e301b: security 0 leaks, check:code 38 files clean + no findings, check:scripts/format clean, test:server 10/10, test:page 3/3, test:tooling 6/6; independent verifier Verify: PASS @ db34a87.
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: All 6 acceptance criteria checked with exact commands and observed results on commit e8a8ee2.
- [x] No test was deleted, skipped, or weakened
  Evidence: No existing tests were deleted, skipped, or weakened; added plugins/memory/test/server.test.ts (6 tests) and plugins/memory/test/memory-view.test.tsx (1 test), all passing alongside task test:tooling (6/6).
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: Documented brettinternet.memory in plugins/memory/README.md, plugins/memory/CHANGELOG.md, and root README.md Plugins table.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: mise exec -- task security (betterleaks) scanned 252.14 KB with 0 leaks; no private hostnames, domains, or tokens committed.

## Notes

ROAM-2 findings (docs/findings.md): (Q4) Confirmed third-party server facets can read ServerRuntime.dataDir and open/reopen a derived node:sqlite DatabaseSync FTS5 index at join(dataDir, 'server', '<name>.sqlite') via self.open(start, stop) (WAL + busy_timeout) across Apply with zero locking errors. Use Chord tables as authoritative backup-covered storage and a rebuildable sidecar FTS5 index for recall search.
