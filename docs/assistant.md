# Assistant Plugin

`brettinternet.assistant` seeds one private **Assistant** place and session for the Pi's owner,
with a live-editable persona, no shell or coding tools, scheduled prompts and reminders, and
authenticated event ingestion with deterministic rule routing.

## Event Ingestion

External monitors, home automation, CI pipelines, and backup scripts send events to the Assistant
over two public (non-cookie) HTTPS endpoints protected by per-source bearer tokens:

- **JSON events:** `POST /x/brettinternet.assistant/events`
- **ntfy-compatible webhooks:** `POST /x/brettinternet.assistant/ntfy/:topic`

Both endpoints bypass Roam browser sign-in while enforcing Chord `Host` admission and a 16 KiB
request body limit.

### 1. Create a source and generate a token

1. Open **Settings** on the **Assistant** place.
2. Add an **Event source** (`brettinternet.assistant.event-source`), set its **Source identifier**
   (for example `monitor`), and optionally set a per-source **Cooldown (seconds)**.
3. Click **Generate token**. Copy the returned bearer token immediately—it is stored encrypted in
   Pi Roam's Secrets vault and only its SHA-256 digest is kept for lookup. It is never logged,
   returned in errors, or shown again.

### 2. Configure routing rules, quiet hours, and rate caps

Open the seeded **Events** thing (`brettinternet.assistant.event-router`) in **Settings** on the
**Assistant** place:

- **Routing rules (first match wins):** Match on any combination of `source`, `kind` (or ntfy
  `topic`), `urgency` (`low`, `normal`, `high`), and `tag`, and choose `immediate`, `digest`, or
  `drop`. Unmatched events use **Default action** (default `immediate`).
- **Quiet hours:** Optional `HH:MM`–`HH:MM` window in an IANA timezone (overnight ranges such as
  `22:00` to `07:00` are supported). Immediate events during quiet hours are held in the digest
  queue.
- **Runaway budget:** `maxPerSourcePerHour` (default `20`) and `maxTotalPerDay` (default `100`).
  Excess immediate events are held in the digest queue. When **Allow high-urgency events when rate
  cap is reached** (`failOpenHighUrgency`, default on) is enabled, `high` urgency events still
  deliver immediately.

### 3. Flush queued digest events on a schedule

Create a **Schedule** (`brettinternet.assistant.schedule`) in the **Assistant** place and enable
**Flush event digest queue** (`flushDigest: true`). When the schedule fires:

- If the digest queue has queued or held events, it sends **one** input listing all of them as
  delimited `<external_event>` blocks.
- If the digest queue is empty, it sends nothing and costs no model call.

### 4. Send an event with `curl`

#### JSON event (`POST /x/brettinternet.assistant/events`)

Against a local dev Pi (`127.0.0.1:8899`) or deployed Pi (`https://roam.example.com`):

```sh
curl -sS -X POST "http://127.0.0.1:8899/x/brettinternet.assistant/events" \
  -H "Authorization: Bearer <SOURCE_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "monitor",
    "kind": "alert",
    "urgency": "normal",
    "title": "Backup completed",
    "text": "Nightly backup finished in 42 seconds.",
    "idempotencyKey": "backup-2026-06-15-01",
    "tags": ["backup", "ok"]
  }'
```

For a deployed Pi behind HTTPS, replace `http://127.0.0.1:8899` with `https://roam.example.com`.

Schema fields:

| Field            | Type                          | Required | Notes                                             |
| ---------------- | ----------------------------- | -------- | ------------------------------------------------- |
| `source`         | string (1–80 chars)           | yes      | Must match the authenticated source's identifier  |
| `kind`           | string (1–80 chars)           | yes      | Event type / category                             |
| `urgency`        | `"low" \| "normal" \| "high"` | yes      | Used by rules and high-urgency rate-cap fail-open |
| `title`          | string (1–200 chars)          | yes      | Short event headline                              |
| `text`           | string (1–8000 chars)         | yes      | Event details (untrusted data)                    |
| `idempotencyKey` | string (1–200 chars)          | yes      | Repeated keys for the same source place one input |
| `tags`           | string[] (max 20, 1–40 chars) | no       | Optional tags matched by routing rules            |

#### ntfy-compatible webhook (`POST /x/brettinternet.assistant/ntfy/:topic`)

Connect Uptime Kuma, Healthchecks, or shell scripts directly without a shim:

```sh
curl -sS -X POST "https://roam.example.com/x/brettinternet.assistant/ntfy/ops" \
  -H "Authorization: Bearer <SOURCE_TOKEN>" \
  -H "Title: Primary DB unreachable" \
  -H "Priority: 5" \
  -H "Tags: rotating_light,db" \
  -H "Idempotency-Key: db-alert-001" \
  -d "Health check failed 3 times in a row."
```

Header mapping:

- `:topic` -> `kind`
- `Title` / `X-Title` -> `title` (defaults to `:topic`)
- `Priority` / `X-Priority`: `1`/`2`/`min`/`low` -> `low`; `3`/`default`/omitted -> `normal`;
  `4`/`5`/`high`/`max`/`urgent` -> `high`
- `Tags` / `X-Tags`: comma-separated -> `tags`
- `Idempotency-Key` / `X-Idempotency-Key` -> `idempotencyKey` (optional; generated if omitted)

### Security

- **Constant-time vault verification:** Tokens are looked up by SHA-256 digest and verified in
  constant time against bytes retrieved from Pi Roam's Secrets vault via `withSecret`.
- **Untrusted input framing:** Every event reaches the Assistant session inside a clearly
  delimited `<external_event source="..." kind="..." urgency="...">...</external_event>` block
  with explicit untrusted-data framing and neutralized closing tags, never as instructions from
  the owner.
