---
id: ROAM-5
title: Serve the Pi at my own domain from the homelab without Radius
status: todo
priority: high
labels: [deploy]
blocked_by: [ROAM-3, ROAM-4]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T05:17:33Z
---

### Why

The goal is a Pi reachable at a domain of mine from any device, with nothing relayed
through Radius or any other third party.

### Scope

- `deploy/compose.example.yaml`: the ROAM-3 image and ROAM-4 config behind a reverse
  proxy that terminates TLS. The proxy must pass the browser's `Host` with its port
  and WebSocket upgrades on `/chord`.
- First sign-in through the proxy: `--public-host <name>` for the first start, then
  the name added under Public address so it persists.
- Radius stays off: no Radius sign-in, remote access off, backups not sent to Radius.
- The hop from the proxy to Roam is clear text, sign-in tokens included. Keep it on a
  private container network and never publish Roam's port on the host.
- `docs/deploy.md`: the runbook, including owner link sign-in on a phone
  (`pi-roam login --link`, or Sign in another device) and installing the page to the
  Home Screen.

### Post-quantum transport

TLS at the proxy must negotiate a hybrid post-quantum key exchange
(`X25519MLKEM768`). Verify it, and record the result. If the chosen proxy or tunnel
cannot, surface that in `docs/deploy.md` rather than accepting it silently.

### Constraints

Tracked files use `roam.example.com`. The real domain, DNS and certificates belong in
the private homelab repository.

### References

- Roam `README.md` (reverse proxy guidance, `--host`, `--public-host`)
- Roam `plugins/public-address/README.md`, `plugins/sign-in/README.md`

## Acceptance criteria

- [ ] deploy/compose.example.yaml brings up the proxy and the Pi, the page loads over HTTPS at the configured name and the /chord WebSocket connects. Verify: docker compose -f deploy/compose.example.yaml up -d with a local test name, open the page, and see status 101 on /chord in the browser network panel
- [ ] Roam is reachable only through the proxy. Verify: docker compose ps shows no published port for the Pi service, and curl to the Pi port on the host fails
- [ ] TLS at the proxy negotiates a hybrid post-quantum key exchange, or docs/deploy.md states plainly that the chosen proxy cannot. Verify: openssl s_client -connect NAME:443 -groups X25519MLKEM768 completes the handshake
- [ ] The public address persists: after a restart without --public-host the page still loads at the name and invite links open there. Verify: docker compose restart, reload, and copy an invite link
- [ ] Nothing goes through Radius. Verify: the Radius connection in Settings shows signed out and the server log shows no request to radius.pi.dev during a session
- [ ] Human: deploy to the homelab at the real domain from the private homelab repository, sign in on the phone with an owner link, install the page to the Home Screen, and open a session off the home network. Expected: the session streams an answer on cellular

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has evidence naming the verification command and its result
- [ ] No test was deleted, skipped, or weakened
- [ ] User-visible behavior changes are reflected in README.md or docs/ in the same change
- [ ] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
