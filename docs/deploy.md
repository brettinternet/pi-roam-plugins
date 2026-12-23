# Deploying Pi Roam in a Container

`deploy/Dockerfile` builds a hardened container image for running a headless Pi Roam server
(`pi-roam server`).

## Install route

The image installs `@earendil-works/pi-roam` from the npm registry rather than the
`dl.earendil.com` shell installer:

- **Exact version pinning**: the Dockerfile reads `devDependencies["@earendil-works/pi-roam"]`
  directly from the repository's `package.json` so the image cannot drift from the workspace
  version.
- **Cryptographic integrity verification**: the Dockerfile downloads the package tarball with
  `npm pack`, verifies its SHA-512 digest against the SRI hash recorded in `bun.lock`, and then
  installs it globally with `npm install --global --ignore-scripts --no-audit --no-fund --omit=dev`
  (npm also verifies registry SHA-512 integrity for all transitive dependencies).
- **No remote installer script or lifecycle scripts**: `--ignore-scripts` prevents arbitrary
  postinstall execution during image builds (`esbuild` ships its prebuilt platform binary via
  `optionalDependencies`).
- **Single pinned runtime**: runs directly on `node:26.15.1-trixie-slim` across `linux/amd64`
  and `linux/arm64`.

## Base image and runtime

- **Base**: `node:26.15.1-trixie-slim` (Node 26.15.1, Debian 13 Trixie).
- **OpenSSH**: `openssh-client` 10.0+ (>= 9.9), supporting `mlkem768x25519-sha256` post-quantum
  hybrid key exchange for SSH hosts.
- **Init (`tini`)**: `ENTRYPOINT ["/usr/bin/tini", "--"]` runs `pi-roam server` as a child
  process (PID > 1), reaps exited session workers, and forwards `SIGTERM`/`SIGINT`. Running
  `pi-roam server` directly as PID 1 breaks `pi-roam status`, `stop`, and `apply` because Pi
  Roam's local-socket protocol validates that the server PID is greater than 1.
- **User**: non-root `node` (`uid=1000`, `gid=1000`).

## Directory layout

Pi Roam uses XDG variables so read-only configuration is separate from writable data (unlike
`--dir /data`, which collapses config into the writable data directory):

| Variable             | Path                   | Purpose                                        |
| -------------------- | ---------------------- | ---------------------------------------------- |
| `XDG_CONFIG_HOME`    | `/config`              | Read-only config (`pi/server/default/pi.json`) |
| `XDG_DATA_HOME`      | `/data`                | Persistent stores, sign-ins, sessions, sockets |
| `XDG_STATE_HOME`     | `/data/state`          | Server logs                                    |
| `XDG_CACHE_HOME`     | `/data/cache`          | Node V8 compile cache for session workers      |
| `NODE_COMPILE_CACHE` | `/data/cache/node-cli` | Node compile cache for the `pi-roam` CLI       |

Pi Roam enforces strict POSIX directory permissions at startup:

- Data, state, and cache directories must be owned by uid `1000` (`node`), mode `0700`, and
  their immediate parent must be owned by `node` or `root` without world-write unless the
  sticky bit is set.
- Config directories (`/config` and `/config/pi/...`) are never written to by Pi Roam and must
  be owned by `node` or `root` with no group-write (unless the user's private group) or
  other-write bits.

## Build

Build from the repository root:

```sh
docker build -f deploy/Dockerfile -t pi-roam:dev .
```

## Hardened run

Create a persistent volume for `/data` and run with dropped capabilities, no new privileges, a
memory limit, and a read-only root filesystem:

```sh
docker volume create pi-roam-data

docker run -d --name pi-roam \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 2g \
  -v pi-roam-data:/data \
  --tmpfs /data/cache:rw,noexec,nosuid,uid=1000,gid=1000,mode=0700,size=256m \
  --tmpfs /tmp:rw,noexec,nosuid,size=256m \
  pi-roam:dev
```

To mount configuration read-only, add `-v /path/to/config:/config:ro`.

### Read-only root filesystem (`--read-only`)

`--read-only` works through startup, serving requests, and `pi-roam apply` with:

- `-v pi-roam-data:/data` (writable persistent volume, owned by uid `1000`, mode `0700`)
- `--tmpfs /tmp:rw,noexec,nosuid,size=256m` (required: Pi Roam creates temporary runtime
  directories such as `pi-roam-radius-*` and `roam-sshr-*` under `/tmp`)
- `--tmpfs /data/cache:rw,noexec,nosuid,uid=1000,gid=1000,mode=0700,size=256m` (optional: keeps
  Node's V8 compile cache in RAM rather than on the `/data` volume; `noexec` is safe)

Verified with `docker exec pi-roam pi-roam apply`, which reloads server and web facets and exits
`0`.

## Loopback networking and Host validation

Pi Roam 1.11.0 binds its HTTP server strictly to `127.0.0.1:8799` and rejects requests whose
`Host` header is neither a loopback name nor an allowed public address (`403`):

```sh
docker exec pi-roam curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8799/
# 200

docker exec pi-roam curl -sS -o /dev/null -w '%{http_code}\n' \
  -H 'Host: unknown.example.com' http://127.0.0.1:8799/
# 403
```

Do not publish port `8799` directly on the host. Serve Pi Roam behind a reverse proxy that
reaches the container's loopback interface (for example, sharing the network namespace) and add
the public hostname (such as `roam.example.com`) in **Public address** Settings.

## Healthcheck

The image defines:

```dockerfile
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=3 \
    CMD ["pi-roam", "status"]
```

Check container health with:

```sh
docker inspect --format '{{.State.Health.Status}}' pi-roam
```

It reports `healthy` while `pi-roam server` answers on `/data/pi/pis/default/server.sock`, and
`unhealthy` after three consecutive failed checks if the server stops or stops answering while
the container remains running.

## Container replacement and persistence

All persistent state (SQLite stores, sign-ins, sessions, and plugin copies) lives in `/data`.
Stopping, removing, and recreating the container against the same `/data` volume preserves
existing sign-ins and sessions without requiring a new owner sign-in.

## Security boundary

This container isolates the host from Pi Roam. It does **not** isolate an agent's shell running
on `This device` from Pi Roam's own data and secrets in `/data`, because both run as uid `1000`
inside the same container. Run agent shells on a separate sandbox machine over SSH when
stronger isolation is required.
