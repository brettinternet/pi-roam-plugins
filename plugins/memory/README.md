# Memory

Curated long-term core memory and searchable dated recall notes for Pi Roam agents.

## Overview

`brettinternet.memory` provides a `Memory` thing (`brettinternet.memory.memory`) that applies at
its place and every place below it (`override: true`). A nearer `Memory` thing can override or
disable memory for a subtree, and callers without Read on the thing receive neither the memory
prompt section nor any memory tools.

## Core memory

Each `Memory` thing holds five owner-visible, owner-editable Markdown notes in fixed order:

- `profile`
- `preferences`
- `projects`
- `people`
- `notifications`

The worker renders non-empty core notes into a single `memory` prompt section strictly bounded by
the configured character budget (default `8000` characters). Output is deterministic and
byte-identical across requests whenever no core note changed.

Owners (Editor+) can edit core notes and toggle settings (`enabled`, `allowCoreEdits`, `budget`)
directly on the Memory page. Agents can read core notes via `read_core` and update them via
`update_core` only at places where `allowCoreEdits` is enabled.

## Recall notes

Agents with Write (`participant`+) can save and forget dated recall notes, and agents with Read
(`viewer`+) can search and read them whole:

- `brettinternet__memory__memory__read_core`
- `brettinternet__memory__memory__update_core`
- `brettinternet__memory__memory__save`
- `brettinternet__memory__memory__search`
- `brettinternet__memory__memory__read`
- `brettinternet__memory__memory__forget`

Each recall note records explicit `provenance` (`user_stated`, `external_observed`, or
`inferred`) preserved verbatim on search and read, plus optional `supersedesId`. Superseded and
forgotten notes are excluded from default search results while remaining readable by id.

## Storage

Authoritative core notes, settings, and recall notes live in Chord documents and tables
(automatically included in `pi.backup`). Recall full-text search uses a rebuildable derived
`node:sqlite` FTS5 sidecar index at `<dataDir>/server/memory-fts.sqlite` outside backups.
