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

The image also pre-creates `/backup` (owned by `node`, mode `0700`) outside `/data` as the
mount point for local folder backups, and `/config/pi/server/default` (owned by `root`, mode
`0755`) as the read-only config mount point.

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

## Configuration from files

`deploy/config/` provides reproducible file-based configuration mounted read-only at
`/config/pi/server/default:ro`:

- `deploy/config/pi.json`: sets `port: 8799`, loads this repository's plugins from the
  bind-mounted `/plugins` folder, turns `pi.radius` off (keeping Radius remote access, sync,
  models, and tools disabled), disables automatic source update checks, and locks
  `kinds["pi.backup.backup"]` to a local `folder` target at `/backup` on `This device` (outside
  `/data`).
- `deploy/config/models.json`: declares model providers with `"!command"` key resolution
  (`"!cat /run/secrets/provider_api_key"`).
- `deploy/config/plugins/.gitkeep`: keeps `/config/pi/server/default/plugins` present on the
  read-only mount so Pi Roam does not attempt to `mkdir` a missing plugin root when the host
  directory is owned by uid `1000`.

### Model provider secrets (`!command`, not `$NAME`)

Always reference provider API keys in `models.json` with `"!command"` (for example
`"!cat /run/secrets/provider_api_key"` for a mounted secret file, or
`"!printenv PROVIDER_API_KEY"` for a container environment variable). `"!command"` runs with the
server process's environment, per request, in memory only — keys are never stored in `/data`,
shown in `pi-roam config`, or written to logs.

Do **not** use `"$NAME"` in a headless container: `pi.shell-env` spawns a login shell with a
minimal environment and ignores variables exported to the container process.

### Plugin source choice: bind-mounted folder

This deployment mounts the repository checkout read-only at `/plugins:ro` and lists `"/plugins"`
in `deploy/config/pi.json`'s `plugins.sources`, rather than using a `git:` source:

- **Offline and deterministic**: a `git:` source requires network access on first start and runs
  `npm install` for transitive dependencies without a lockfile. A bind-mounted folder needs no
  container network access and uses dependencies installed and verified on the host from
  `bun.lock` (`bun install --ignore-scripts`). Pi Roam never runs `npm` inside a folder source.
- **Read-only friendly**: the container only reads `/plugins:ro` and never clones or installs
  packages into `/data/plugin-copies/` at startup.
- **Fast local rollouts**: edits or `git pull` on the host apply without rebuilding the image.

#### Rolling out a plugin change

1. Update the repository checkout on the host (for example `git pull` or a local edit under
   `plugins/<name>/`).
2. If any `package.json` dependencies changed, install them on the host before applying:

    ```sh
    bun install --ignore-scripts
    ```

3. Apply the change in the running container:

    ```sh
    docker exec pi-roam pi-roam apply
    ```

    `pi-roam apply` rebuilds and hot-reloads changed server, worker, and web facets without
    restarting the container. If `package.json` dependencies changed, run
    `docker restart pi-roam` after `bun install --ignore-scripts`.

## Hardened run

Create persistent volumes for `/data` and `/backup` (outside `/data`), prepare a read-only
secret file on the host (for example `/run/secrets/provider_api_key`, mode `0444` or owned by
uid `1000` mode `0400`), and run with dropped capabilities, no new privileges, a memory limit,
and a read-only root filesystem:

```sh
docker volume create pi-roam-data
docker volume create pi-roam-backup

docker run -d --name pi-roam \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 2g \
  -v pi-roam-data:/data \
  -v pi-roam-backup:/backup \
  -v "$PWD/deploy/config:/config/pi/server/default:ro" \
  -v "$PWD:/plugins:ro" \
  -v /path/to/provider_api_key:/run/secrets/provider_api_key:ro \
  --tmpfs /home/node:rw,nosuid,uid=1000,gid=1000,mode=0700,size=256m \
  --tmpfs /data/cache:rw,noexec,nosuid,uid=1000,gid=1000,mode=0700,size=256m \
  --tmpfs /tmp:rw,noexec,nosuid,size=256m \
  pi-roam:dev
```

Validate the loaded configuration and plugin state:

```sh
docker exec pi-roam pi-roam config check
docker exec pi-roam pi-roam plugin list --json
```

`pi-roam config check` re-reads all layers (`pi.json`, `models.json`, `mcp.json`,
`keybindings.json`), waits for each config owner to apply its entries, and exits `0` only when
every entry is applied without errors. Note that `/plugins` must contain at least one plugin
under `plugins/` for the folder source to apply.

### Read-only root filesystem (`--read-only`)

`--read-only` works through startup, serving requests, creating sessions, and `pi-roam apply`
with:

- `-v pi-roam-data:/data` (writable persistent volume, owned by uid `1000`, mode `0700`)
- `-v pi-roam-backup:/backup` (writable backup volume outside `/data`, owned by uid `1000`, mode
  `0700`)
- `--tmpfs /home/node:rw,nosuid,uid=1000,gid=1000,mode=0700,size=256m` (required for sessions
  started without a project: Pi Roam creates session scratch folders under
  `/home/node/.local/share/pi/scratch/`, outside `/data`; replace with a persistent volume if
  scratch directories should survive restarts)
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

## Backup and restore drill

With `deploy/config/pi.json`, `pi.backup` is locked on and uploads the server store and every
session store to `/backup` on `This device` (outside `/data`).

To test restoring into a fresh data volume, run `pi-roam restore --from /backup` in a one-shot
container against a brand-new `/data` volume with the backup volume mounted read-only. Because
`pi-roam restore` requires a supervised server (`pi-roam start`) rather than a foreground
`pi-roam server`, it starts its own supervised Pi inside the one-shot container, stages and
applies the restore, and prints the restored owner link (stop the temporary server before the
container exits so SQLite closes cleanly):

```sh
docker volume create pi-roam-data-restored

docker run --rm \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 2g \
  -v pi-roam-data-restored:/data \
  -v pi-roam-backup:/backup:ro \
  -v "$PWD/deploy/config:/config/pi/server/default:ro" \
  -v "$PWD:/plugins:ro" \
  -v /path/to/provider_api_key:/run/secrets/provider_api_key:ro \
  --tmpfs /home/node:rw,nosuid,uid=1000,gid=1000,mode=0700,size=256m \
  --tmpfs /data/cache:rw,noexec,nosuid,uid=1000,gid=1000,mode=0700,size=256m \
  --tmpfs /tmp:rw,noexec,nosuid,size=256m \
  pi-roam:dev \
  sh -c 'pi-roam restore --from /backup && pi-roam stop'
```

Then start a normal `pi-roam:dev` container against `pi-roam-data-restored:/data` and confirm
the restored sessions are present. Save the Pi's recovery key (shown in Global → Backup
Settings) if you also want stored logins in the vault carried over; without it, sessions and
server data restore and providers declared in `models.json` remain active via `"!command"`.

## Security boundary

This container isolates the host from Pi Roam. It does **not** isolate an agent's shell running
on `This device` from Pi Roam's own data and secrets in `/data`, because both run as uid `1000`
inside the same container. Run agent shells on a separate sandbox machine over SSH when
stronger isolation is required.
