---
id: ROAM-4
title: Configure the Pi from files (plugins, model provider, Radius off)
status: todo
labels: [deploy]
blocked_by: [ROAM-3]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T05:17:33Z
---

### Why

A homelab deployment should be reproducible from files, not from clicks. Roam reads
`pi.json`, `mcp.json` and `models.json` from the Pi's config folder and from device
policy (`/etc/pi/` on Linux), and accepts secrets only as `"$NAME"` or `"!command"`
references.

### Scope

- `deploy/config/pi.json` example: `host`, `port`, and the `plugins` section
  (`sources` naming this repository, `off` for what self-hosting does not use, such as
  Radius remote access and Radius backup).
- How this repository's plugins reach the container: a pinned git source or a
  bind-mounted folder source. Pick one and record why. A git source installs at start
  and needs the network on first start; a folder source needs `node_modules` installed
  by us, since Roam never runs npm in a plugin folder.
- A model provider declared in `models.json` with its key as a `"$NAME"` reference
  resolved from the container environment.
- `pi-roam config check` as the validation step.

### Constraints

- Tracked examples use placeholders only (`roam.example.com`, `$PROVIDER_API_KEY`).
- Roam never writes to the config folder; mount it read-only.

### References

- Roam `README.md` ("Config files")
- Roam `docs/writing-plugins.md` step 5, `schemas/pi-roam.schema.json`
- Roam `plugins/providers/README.md` (`models.json`, key forms)

## Acceptance criteria

- [ ] A container started with only deploy/config mounted read-only and its environment set comes up with this repository's plugins loaded. Verify: docker exec CONTAINER pi-roam plugin list --dir /data --json lists a plugin from this repository as on
- [ ] The config validates. Verify: docker exec CONTAINER pi-roam config check --dir /data exits 0
- [ ] A model provider declared in models.json answers in a new session with its key resolved from the environment, and the key value appears in no tracked file and no log. Verify: send a message and get an answer; rg for the key value in the repository and the server log prints nothing
- [ ] After a fresh start Radius remote access is off and no backup target is Radius. Verify: Home shows Only on this device before a host name is added, and pi-roam plugin list shows the configured plugins off
- [ ] docs/deploy.md explains the plugin source choice (pinned git source or mounted folder) and how to roll out a plugin change. Verify: follow it to roll out a one-line change

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
