---
id: ROAM-3
title: Build a hardened container image for a headless Pi Roam server
status: in-progress
priority: high
labels: [deploy]
created: 2026-12-23T05:17:33Z
updated: 2026-12-23T07:25:40Z
---

### Why

The homelab deployment needs an image. Roam ships no Dockerfile or compose file. The
documented installer downloads from `dl.earendil.com`; the npm package
`@earendil-works/pi-roam` also carries the `pi-roam` binary.

### Scope

- `deploy/Dockerfile`: Node 26.15.1 base, Pi Roam pinned to the version in this
  repository's `package.json`, non-root user, `pi-roam server` as the foreground
  process, and XDG directories separating writable data (`XDG_DATA_HOME=/data`,
  `XDG_STATE_HOME=/data/state`, `XDG_CACHE_HOME=/data/cache` or tmpfs) from a
  separate read-only config mount (`XDG_CONFIG_HOME=/config`) so ROAM-4 can mount
  config read-only (passing `--dir /data` would collapse config into writable `/data`).
- Decide and record the install route (npm package or installer) and why. Prefer the
  one that pins an exact version and verifies integrity.
- Hardening flags to test and document: `--cap-drop ALL`, `--security-opt
  no-new-privileges`, a memory limit, and whether `--read-only` works with a tmpfs
  for the runtime and cache directories (Apply builds plugins and Node writes a compile
  cache, so this needs testing rather than assuming).
- A healthcheck based on `pi-roam status`.

### Constraints

- Pi Roam 1.11.0 hardcodes its HTTP listener to `127.0.0.1` (`dist/src/server.js`);
  there is no `--host` or `--public-host` CLI flag. Reaching it from a reverse proxy
  on the homelab is handled in ROAM-5 (e.g. shared network namespace or loopback proxy
  sidecar), and public host names are added in **Public address** Settings.
- Roam refuses a data directory whose parent is not owned by the user or root, or is
  world-writable without the sticky bit, and refuses config directories writable by
  others or a non-private group. Volume mounts must satisfy both.
- If ROAM-14 uses OpenSSH from this container image to connect to the sandbox machine,
  include OpenSSH 9.9+ so `mlkem768x25519-sha256` is available.
- The container protects the host from Roam. It does not separate the agent's shell
  from Roam's own secrets, which live in the same data directory under the same user.
  ROAM-14 covers that.

### References

- Roam `README.md` ("The command", directories, `XDG_*`, sockets, supervisor)
- Roam `plugins/public-address/README.md`

## Acceptance criteria

- [x] The image builds with Pi Roam pinned to the version in package.json. Verify: docker build -f deploy/Dockerfile -t pi-roam:dev . exits 0 and pi-roam status in a running container reports that version
  Evidence: commit cd246a7: docker build -f deploy/Dockerfile -t pi-roam:dev . exited 0 (verified @earendil-works/pi-roam@1.11.0 SHA-512 against bun.lock); docker exec pi-roam status reported running with version 1.11.0 matching package.json.
- [x] The container runs as a non-root user with --cap-drop ALL and --security-opt no-new-privileges, answers on loopback (127.0.0.1), and refuses an unknown Host header. Verify: docker run with those flags, then docker exec curl to 127.0.0.1 returns 200 and an unknown Host header is rejected
  Evidence: commit cd246a7: docker run --cap-drop ALL --security-opt no-new-privileges --memory 2g ran as uid=1000(node) gid=1000(node); docker exec curl http://127.0.0.1:8799/ returned 200; curl -H 'Host: evil.example.com' http://127.0.0.1:8799/ returned 403; OpenSSH_10.0p2 with mlkem768x25519-sha256 verified.
- [x] The Pi survives a container replacement: stop, remove and start again on the same /data volume keeps the sign-in and sessions. Verify: sign in, recreate the container, reload the page still signed in
  Evidence: commit cd246a7: signed in via POST http://127.0.0.1:8799/_pi-roam/sign-in/owner/ (token upgraded /chord WebSocket with HTTP 101), ran docker stop && docker rm, started a replacement container on the same /data volume, and verified the same token still upgraded /chord with HTTP 101 while an invalid token returned 401.
- [x] The read-only root filesystem result is recorded in docs/deploy.md: either the exact tmpfs mounts that make --read-only work through an Apply, or what fails. Verify: docker run --read-only with the documented mounts, then pi-roam apply
  Evidence: commit cd246a7: docs/deploy.md documents --read-only with -v pi-roam-data:/data, --tmpfs /tmp:rw,noexec,nosuid,size=256m, and optional --tmpfs /data/cache:rw,noexec,nosuid,uid=1000,gid=1000,mode=0700,size=256m; verified docker run --read-only with those mounts followed by docker exec pi-roam apply exited 0 ('server reloaded', 'web reloaded', 'applied').
- [x] The image healthcheck reports healthy while the server runs and unhealthy after it is stopped. Verify: docker inspect --format {{.State.Health.Status}}
  Evidence: commit cd246a7: HEALTHCHECK CMD ['pi-roam', 'status']; docker inspect --format '{{.State.Health.Status}}' reported healthy while running, and transitioned to unhealthy after docker exec pi-roam stop.
- [x] docs/deploy.md records the install route chosen (npm package or installer) and why. Verify: read the section
  Evidence: commit cd246a7: docs/deploy.md section 'Install route' documents choosing the npm package (@earendil-works/pi-roam) over the dl.earendil.com installer with exact package.json pinning, SHA-512 verification against bun.lock, and --ignore-scripts.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit c615b75 (security: 0 leaks, check:code: 6 files, check:scripts, check:format, test:tooling 4/4 passed).
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: All 6 acceptance criteria have verification commands and observed results recorded against commit cd246a7.
- [x] No test was deleted, skipped, or weakened
  Evidence: No tests deleted, skipped, or weakened; mise exec -- task test passed (4/4 tooling tests).
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: Documented in docs/deploy.md and linked from README.md in commit cd246a7.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: task security (betterleaks) found no leaks; docs/deploy.md uses only placeholder roam.example.com and unknown.example.com.
