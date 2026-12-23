# Assistant

Seeds one private personal **Assistant** place and session for the Pi's owner, with an
owner-editable persona and no shell or coding tools.

## What it seeds

On a fresh Pi (at server startup or Apply), `brettinternet.assistant` idempotently seeds:

1. **Private `Assistant` place** (`brettinternet.assistant.place`, `private: true`, owned by the
   Pi's owner). Because the place is Private and omits `make`, no other person sees it and only
   server code creates it.
2. **One private `Assistant` session** (`pi.sessions.session`, `shared: false`) inside that place.
   Because the session is Private, its `pi.agent-to-agent` inbox defaults to `replies` only so
   other sessions cannot send it unsolicited messages.
3. **Persona instructions** (`pi.prompt.instructions`, named `Persona`, fixed in the Assistant
   place) seeded with `DEFAULT_PERSONA`. Edit it live in **Settings** on the Assistant place;
   changes take effect on the next model request without restarting.
4. **Tool lockdown** scoped strictly to the Assistant place:
    - `pi.tools.coding` override with all coding switches (`read`, `write`, `edit`, `bash`,
      `manage`) disabled.
    - `pi.terminals.tools` override with all terminal switches (`open`, `send`, `read`, `capture`,
      `list`, `close`, `manage`) disabled.
    - `pi.docs.tools` override with `list`, `read`, and `manage` disabled.
    - `This device` (`pi.environments.this-device`) hidden at the Assistant place so the session
      works nowhere and has no local machine access.

Seeding progress is persisted in a Chord document (`brettinternet.assistant.seed`), so repeated
Applies and server restarts never create a second place or session.

## Persona and `<identity>`

Pi Roam's built-in `pi.docs` plugin installs its `<identity>` prompt section globally on every
session via `HarnessPlugins` (`plugins/docs/worker.ts`) and cannot be removed per place.

- **What disabling `This device` and `pi.docs.tools` changes:** `<identity>` trims down to its
  three-sentence `IDENTITY_BASE` (`You are Pi, the agent of Pi Roam...`), omitting both the docs
  tool instructions and local Pi Roam plugin-development source paths.
- **What `Persona` (`pi.prompt.instructions`) controls:** It renders in `<workspace_instructions>`
  after `<identity>`, in the Assistant place only, and stays byte-identical across requests when
  unchanged (preserving provider prompt caching). It shapes the assistant's role, tone, style,
  formatting rules, and behavioral constraints, but cannot delete the base `<identity>` block
  above it.

## Server API

Other server plugins import `Assistant` from `@brettinternet/pi-roam-assistant/contract.server`:

- `Assistant.seeded`: `{ place, session, persona } | null`
- `Assistant.ensureSeeded({}, ctx)`: idempotently ensures the seeded resources exist
- `Assistant.send({ text, requestId, source?, whenBusy? }, ctx)`: thin wrapper over
  `SessionControl.send` authoring inputs as `{ kind: "plugin", plugin: "brettinternet.assistant" }`,
  deduplicated by `requestId`, and drawn in the transcript with `AssistantInput`
  (`brettinternet.assistant.input`).
