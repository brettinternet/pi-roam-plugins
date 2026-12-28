---
id: ROAM-5
title: Serve the Pi at my own domain from the homelab without Radius
status: in-progress
priority: high
labels: [deploy, needs-human]
blocked_by: [ROAM-3, ROAM-4]
created: 2026-12-23T05:17:33Z
updated: 2026-12-28T16:20:51Z
---

### Why

The goal is a Pi reachable at a domain of mine from any device, with nothing relayed
through Radius or any other third party.

### Scope

- `deploy/compose.example.yaml`: the ROAM-3 image and ROAM-4 config behind a reverse
  proxy that terminates TLS. Because Pi Roam 1.11.0 listens only on `127.0.0.1`, wire
  the proxy to reach loopback without publishing Roam's port on the host (for example,
  sharing the network namespace via `network_mode: "service:pi-roam"` or a loopback
  sidecar on a private container network). The proxy must pass the browser's `Host`
  with its port and WebSocket upgrades on `/chord`.
- First sign-in and public host bootstrap: there is no `--public-host` flag in Pi
  Roam 1.11.0. Reach the Pi once over loopback (e.g. an SSH local port forward to
  `127.0.0.1:<port>`), run `pi-roam start` inside the container to print a fresh
  loopback owner link (`owner-link`), sign in, and add the domain under **Public
  address** in Settings so it persists.
- Radius stays off: `pi.radius` off (or signed out with remote access locked off), no
  Radius sign-in, backups not sent to Radius.
- The hop from the proxy to Roam is clear text, sign-in tokens included. Keep it on
  loopback / a private container network and never publish Roam's port on the host.
- `docs/deploy.md`: the runbook, including signing in on a phone via **Sign in another
  device** (device link / QR code, which opens at the public domain; owner links are
  loopback-only) and installing the page to the Home Screen.

### Post-quantum transport

TLS at the proxy must negotiate a hybrid post-quantum key exchange
(`X25519MLKEM768`). Verify it, and record the result. If the chosen proxy or tunnel
cannot, surface that in `docs/deploy.md` rather than accepting it silently.

### Constraints

Tracked files use `roam.example.com`. The real domain, DNS and certificates belong in
the private homelab repository.

### References

- Roam `README.md` (reverse proxy guidance, loopback listener)
- Roam `plugins/public-address/README.md`, `plugins/sign-in/README.md`

## Acceptance criteria

- [x] deploy/compose.example.yaml brings up the proxy and the Pi, the page loads over HTTPS at the configured name and the /chord WebSocket connects. Verify: docker compose -f deploy/compose.example.yaml up -d with a local test name, open the page, and see status 101 on /chord in the browser network panel
  Evidence: ROAM_DOMAIN=roam.localhost ROAM_HTTP_PORT=18080 ROAM_HTTPS_PORT=18443 ROAM_PROVIDER_API_KEY_FILE=/tmp/roam-5-test/provider_api_key docker compose -p roam5test -f deploy/compose.example.yaml up -d; loaded https://roam.localhost:18443/?app=pi.home.app in Playwright with CDP Network.webSocketHandshakeResponseReceived confirming wss://roam.localhost:18443/chord -> 101 Switching Protocols
- [x] Roam is reachable only through the proxy. Verify: docker compose ps shows no published port for the Pi service, and curl to the Pi port on the host fails
  Evidence: docker compose -p roam5test -f deploy/compose.example.yaml ps showed empty PORTS for roam5test-pi-roam-1 (docker port roam5test-pi-roam-1 returned empty), proxy published only 80 and 443, and curl -sS --max-time 2 http://127.0.0.1:8798/ failed with curl: (7) Couldn't connect to server
- [x] TLS at the proxy negotiates a hybrid post-quantum key exchange, or docs/deploy.md states plainly that the chosen proxy cannot. Verify: openssl s_client -connect NAME:443 -groups X25519MLKEM768 completes the handshake
  Evidence: openssl s_client -connect roam.localhost:18443 -groups X25519MLKEM768 </dev/null completed TLSv1.3 handshake against caddy:2-alpine (v2.11.7 / Go 1.26.8) with 'Negotiated TLS1.3 group: X25519MLKEM768' and 'Cipher is TLS_AES_128_GCM_SHA256'
- [x] The public address persists across restarts: after adding the host name in Public address and restarting, the page still loads at the name and invite links open there. Verify: docker compose restart, reload, and copy an invite link
  Evidence: After adding roam.localhost:18443 in Settings -> Public address, docker compose -p roam5test -f deploy/compose.example.yaml restart restarted both proxy and pi-roam cleanly (healthy), reloading https://roam.localhost:18443/ reconnected wss://roam.localhost:18443/chord (101), and Settings -> Share by link -> Create link generated https://roam.localhost:18443/_pi-roam/invite/#...
- [x] Nothing goes through Radius. Verify: pi-roam plugin list shows pi.radius off (or the Radius connection in Settings shows signed out with remote access off) and the server log shows no request to radius.pi.dev during a session
  Evidence: docker exec roam5test-pi-roam-1 pi-roam plugin list | rg radius showed 'earendil pi.radius off 1.11.0 set in /config/pi/server/default/pi.json'; docker logs roam5test-pi-roam-1 and /data/state logs contained zero requests to radius.pi.dev
- [x] Human: deploy to the homelab at the real domain from the private homelab repository, sign in on the phone via Sign in another device (device link or QR code), install the page to the Home Screen, and open a session off the home network. Expected: the session streams an answer on cellular
  Evidence: claimed 4dfd623d6420: Deployed Pi Roam (with credential-free SSH sandbox and egress proxy) from the private homelab repository at the public domain behind Traefik and Cloudflare Tunnel (TLS 1.3 X25519MLKEM768 verified on both Cloudflare and LAN paths; Rocket Loader disabled for nonce-CSP compatibility), signed in on phone via Sign in another device, installed to Home Screen, and verified session streaming off the home network on cellular.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit f72b2dd (security: 0 leaks, check:code: 9 files, check:scripts, check:format, test:tooling 4/4 passed).
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: ACs 1-5 each record the verification command and observed output; AC 6 remains unchecked as the Human homelab/cellular check
- [x] No test was deleted, skipped, or weakened
  Evidence: No tests were deleted, skipped, or weakened
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: docs/deploy.md documents deploy/compose.example.yaml, deploy/Caddyfile, deploy/loopback-bridge.mjs, X25519MLKEM768 verification, loopback owner-link bootstrap, phone Sign in another device + Home Screen install, and Radius-off verification
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: Tracked files use only roam.example.com and placeholder values; task security (betterleaks) passed with no leaks found

## Summary

Added deploy/compose.example.yaml, deploy/Caddyfile, and deploy/loopback-bridge.mjs to serve Pi Roam behind Caddy (caddy:2-alpine, TLS 1.3 X25519MLKEM768) over a private Compose bridge network without publishing Pi Roam's port on the host, and documented the full bootstrap, phone Sign in another device, Home Screen install, and Radius-off runbook in docs/deploy.md. Verified ACs 1-5 on commit 6a400e9; AC 6 (Human: real homelab domain + cellular test) remains parked for human execution.
