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
  models, and tools disabled), disables automatic source update checks, switches every Global
  coding tool off (`kinds["pi.tools.coding"]`, see [Agent sandbox machine](#agent-sandbox-machine)),
  and locks `kinds["pi.backup.backup"]` to a local `folder` target at `/backup` on `This device`
  (outside `/data`).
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

Do not publish port `8799` directly on the host. Serve Pi Roam behind a reverse proxy on a
private container network (see [Serving at your own domain](#serving-at-your-own-domain)) and
add the public hostname (such as `roam.example.com`) in **Public address** Settings.

## Serving at your own domain

`deploy/compose.example.yaml`, `deploy/Caddyfile`, and `deploy/loopback-bridge.mjs` run the
hardened Pi Roam container behind Caddy (`caddy:2-alpine`) with automatic HTTPS and no Radius
dependency.

### Architecture and network isolation

- **No published Pi Roam port**: only the `proxy` service publishes ports (`80` and `443`).
  The `pi-roam` service publishes no ports on the host (`docker compose ps` shows an empty
  `PORTS` column for `pi-roam`).
- **Private clear-text hop**: traffic from Caddy to Pi Roam (including sign-in tokens) is
  clear text. Because Pi Roam 1.11.0 binds strictly to `127.0.0.1:8799`, `pi-roam` runs
  `deploy/loopback-bridge.mjs` to forward `0.0.0.0:8798 -> 127.0.0.1:8799` exclusively on the
  private `pi-roam-net` bridge network. Using a private bridge network instead of
  `network_mode: "service:proxy"` avoids the Docker Compose parallel-restart race during
  `docker compose restart` and lets Caddy and Pi Roam restart or upgrade independently.
- **Headers and WebSockets**: Caddy's `reverse_proxy pi-roam:8798` preserves the browser's
  `Host` header (including any non-default port) and proxies WebSocket upgrades on `/chord`
  automatically.
- **Radius stays off**: `deploy/config/pi.json` keeps `pi.radius` off, so nothing signs in to
  Radius, backups stay on the local `/backup` volume, and no requests go to `radius.pi.dev`.

### Start the stack

Copy `deploy/compose.example.yaml`, `deploy/Caddyfile`, `deploy/loopback-bridge.mjs`, and
`deploy/config/` into your private homelab repository and replace `roam.example.com` with your
real domain (with DNS `A`/`AAAA` pointing at the host and ports `80`/`443` reachable for ACME).

Prepare the provider API key secret file (mode `0444`, or owned by uid `1000` mode `0400`),
then start the stack:

```sh
ROAM_DOMAIN=roam.example.com \
ROAM_PROVIDER_API_KEY_FILE=/run/secrets/provider_api_key \
  docker compose -f deploy/compose.example.yaml up -d
```

For local testing without public DNS, use a `*.localhost` name (Caddy issues an internal CA
certificate automatically) or set `ROAM_TLS="tls internal"` for another local hostname. If
ports `80`/`443` are already in use on your workstation, override `ROAM_HTTP_PORT` and
`ROAM_HTTPS_PORT`:

```sh
ROAM_DOMAIN=roam.localhost \
ROAM_HTTP_PORT=18080 \
ROAM_HTTPS_PORT=18443 \
ROAM_PROVIDER_API_KEY_FILE=/path/to/provider_api_key \
  docker compose -f deploy/compose.example.yaml up -d
```

Verify that `pi-roam` has no published host port and is healthy:

```sh
docker compose -f deploy/compose.example.yaml ps
curl -sS --max-time 2 http://127.0.0.1:8799/ # should fail on the homelab host
```

### Post-quantum TLS verification

Caddy (`caddy:2-alpine`, verified with Caddy v2.11.7 built on Go 1.26.8) negotiates TLS 1.3
with the hybrid post-quantum key exchange `X25519MLKEM768` by default. Verify it against your
proxy with OpenSSL 3.5+:

```sh
openssl s_client -connect roam.example.com:443 -groups X25519MLKEM768 </dev/null 2>&1 \
  | grep -E 'Protocol|Cipher|Negotiated TLS1\.3 group'
```

Expected output includes:

```text
Negotiated TLS1.3 group: X25519MLKEM768
Protocol: TLSv1.3
```

### First sign-in and public host bootstrap

Pi Roam 1.11.0 has no `--public-host` flag and refuses requests for unknown `Host` headers
(`403`) until the public hostname is saved in **Public address** Settings. Bootstrap once over
loopback without publishing port `8799`:

1. On the homelab host, start a temporary loopback-only bridge from host `127.0.0.1:8799` to
   `127.0.0.1:8799` inside the running `pi-roam` container (keep it running only for this
   step):

    ```sh
    PI_ROAM_CID="$(docker compose -f deploy/compose.example.yaml ps -q pi-roam)"
    node -e '
      const net = require("node:net"), cp = require("node:child_process");
      const cid = process.argv[1];
      net.createServer((s) => {
        const c = cp.spawn("docker", ["exec", "-i", cid, "node", "-e",
          "const n=require(\"node:net\").connect(8799,\"127.0.0.1\");process.stdin.pipe(n);n.pipe(process.stdout);"]);
        s.pipe(c.stdin); c.stdout.pipe(s);
        s.on("close", () => c.kill()); s.on("error", () => c.kill()); c.on("exit", () => s.destroy());
      }).listen(8799, "127.0.0.1", () => console.log("Loopback bridge ready on 127.0.0.1:8799"));
    ' "$PI_ROAM_CID"
    ```

2. From your workstation, forward port `8799` over SSH (keep port `8799` unchanged because Pi
   Roam checks that loopback requests carry `Host: 127.0.0.1:8799` or `Host: localhost:8799`):

    ```sh
    ssh -N -L 8799:127.0.0.1:8799 <homelab-host>
    ```

3. Print a fresh one-time owner link from inside the container:

    ```sh
    docker compose -f deploy/compose.example.yaml exec pi-roam pi-roam start
    ```

4. Open the printed `http://127.0.0.1:8799/_pi-roam/sign-in/owner/#...` URL in your browser to
   sign in as owner.
5. Add your public hostname so it persists in `/data`:
    - Open **Your settings** (top-right name) → **Sign-ins and security** → **Sign in another
      device** → **Add a host name** (or **Coding** → **Settings** → **Public address**).
    - Enter `roam.example.com` (include `:port` only if serving HTTPS on a non-443 port) and
      click **Add**.
6. Under **Sign in from another device**, click **Sign in another device** to generate a
   one-time device link (`https://roam.example.com/_pi-roam/sign-in/link/#...`).
7. Press `Ctrl-C` on both the temporary loopback bridge and the SSH tunnel.
8. Open the device link in your browser at `https://roam.example.com/` and verify in DevTools
   Network that `wss://roam.example.com/chord` upgrades with status `101 Switching Protocols`.

The public address is stored in `/data` and survives `docker compose -f
deploy/compose.example.yaml restart`; after restarting, the page still loads at
`https://roam.example.com/` and invite links created under **Settings** → **Share by link**
open at `https://roam.example.com/_pi-roam/invite/#...`.

### Sign in on a phone and install to Home Screen

Owner links (`pi-roam start`) are loopback-only and will not sign in a phone over the public
domain. Use a one-time device link instead:

1. On an already signed-in browser, open **Your settings** → **Sign-ins and security** →
   **Sign in another device** (or Global **Settings** → **Public address** → **Sign in another
   device**).
2. Scan the QR code with your phone (or send yourself the `https://roam.example.com/_pi-roam/sign-in/link/#...`
   link) and open it before it expires.
3. Install the signed-in page to your Home Screen:
    - **iOS (Safari)**: tap **Share** → **Add to Home Screen** → **Add**.
    - **Android (Chrome)**: tap the menu (`⋮`) → **Add to Home screen** / **Install app**.

### Verify Radius stays off

Confirm `pi.radius` is off and no traffic targets `radius.pi.dev`:

```sh
docker compose -f deploy/compose.example.yaml exec pi-roam pi-roam plugin list | grep radius
# earendil   pi.radius   off   1.11.0   set in /config/pi/server/default/pi.json

docker compose -f deploy/compose.example.yaml logs pi-roam | grep radius.pi.dev || echo "none"
```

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

## Agent sandbox machine

Agents' shells never run in the `pi-roam` container. With coding or terminal tools on for
`This device`, an agent's `bash` runs as uid `1000` beside the server and reads Pi Roam's stores,
sign-ins, and vault in `/data` (see [docs/findings.md](findings.md#9-agent-shell-on-this-device)).
Instead, `deploy/compose.example.yaml` runs a second, credential-free container, `sandbox`, that
Pi reaches as an SSH host, and the tools are switched off everywhere else.

### Architecture

- **`sandbox`** (`deploy/sandbox/`): the same `node:26.15.1-trixie-slim` base as Pi Roam (Debian
  13, glibc, same arch) with `openssh-server`, `git`, and `curl`. `sshd` listens on `2222`,
  admits only user `agent` (uid `1001`) with Pi's key, and accepts no password. It holds no
  provider key, sign-in, vault, or Pi data folder; its only private key is `sshd`'s own host key
  (root-only, unreadable by `agent`). Pi's public key comes from `ROAM_SANDBOX_AUTHORIZED_KEYS`
  and is written at each start to root-owned `/run/sandbox/authorized_keys`, so `agent` cannot
  add keys. The host key persists on the `sandbox-ssh` volume so Pi's trusted fingerprint
  survives restarts; `agent`'s home (projects and pi-env's staged daemon) is the `sandbox-home`
  volume.
- **`sandbox-net`** (`internal: true`): no route out. Only `pi-roam` (its SSH client) and
  `egress` share it with the sandbox. `pi-roam`'s loopback bridge sets
  `ROAM_BRIDGE_ALLOW: proxy`, so it drops connections from any address but Caddy's and the
  sandbox cannot reach Pi Roam's listener.
- **`egress`** (`deploy/egress/`): a `tinyproxy` forward proxy, the sandbox's only way out. It
  reaches only the hosts in `deploy/egress/allowlist` (npm registry and GitHub) over HTTPS
  (`CONNECT` to `443`) or HTTP, and refuses everything else with `403`. `sshd` sets
  `HTTP(S)_PROXY` for every session. Add a line to the allowlist (an anchored extended regex) for
  each host a demo needs.

### Set up

1. Start the stack as in [Start the stack](#start-the-stack), sign in, and open Global
   **Settings** → **Things** → **New here** → **SSH host**. Choose **Pi's key** and copy the
   public key it shows.
2. Restart the sandbox with that key:

    ```sh
    ROAM_SANDBOX_AUTHORIZED_KEYS='ssh-ed25519 AAAA... pi-roam-ssh' \
      docker compose -f deploy/compose.example.yaml up -d sandbox
    ```

3. Fill **Host** `sandbox`, **Port** `2222`, **User** `agent`, then **Test connection**. Compare
   the fingerprint with the sandbox's own before **Trust this key**:

    ```sh
    docker compose -f deploy/compose.example.yaml exec sandbox \
      ssh-keygen -lf /etc/ssh/sandbox/ssh_host_ed25519_key.pub
    ```

    All four steps pass (Reach the host, Host key, Sign in, Pi on the host: `linux aarch64` or
    `x86_64`, home `/home/agent`). Click **Make**.

4. Switch the agents' tools off at Global. `deploy/config/pi.json` already turns off every
   **Coding tools** switch (`read`, `write`, `edit`, `bash`, and `manage`). Terminal tools take no
   value from `pi.json` (`pi-roam config check`: "Values and locks are only for a kind Pi keeps
   one thing of"), so in Global **Settings** → **Agent tools** → **Terminal tools**, switch every
   tool off, including **Agents pick their own tools**.
5. Make the demo place: **New project…** with its folder on the sandbox (for example
   `/home/agent/demo` on `agent@sandbox`). In the project's **Settings**:
    - **Machines** → **This device** → **Disable here**, so its sessions can work only on the
      sandbox.
    - **Agent tools** → **Coding tools** → **Override here**, with **Read**, **Write**, **Edit**,
      and **Run commands** checked.
    - **Agent tools** → **Terminal tools** → **Override here**, with every terminal tool checked.

The Global coding tools value carries no lock, because a locked value would stop the demo
place's override from applying. A person at Editor could switch Global's tools on again; keep
Editor at Global to owners.

### Verify

- A session in the demo place runs on the sandbox: asking the agent for `hostname; id` returns
  the sandbox's container ID and `uid=1001(agent)`, matching
  `docker compose exec -u agent sandbox sh -c 'hostname; id'`, not the `pi-roam` container's.
- A session elsewhere (no project, or another place) has only `codemode` and `handoff`: no
  `bash`, `read`, `write`, `edit`, or `pi__terminals__tools__*`.
- In the demo place, `pi__control__*` (apply, restart, plugin sources) is refused: it needs Work
  on This device.
- The sandbox holds no credentials:

    ```sh
    docker compose -f deploy/compose.example.yaml exec sandbox env
    docker compose -f deploy/compose.example.yaml exec -u agent sandbox \
      grep -rIlE 'sk-ant-|BEGIN [A-Z ]*PRIVATE KEY' /home/agent /tmp /etc
    ```

- Egress is allowlisted: from the sandbox, `curl https://registry.npmjs.org/` answers `200` and
  `curl https://example.com/` fails with `CONNECT tunnel failed, response 403`.

### Post-quantum SSH transport

`pi.ssh` spawns the `pi-roam` container's system `ssh` (OpenSSH 10.0p2), which offers
`mlkem768x25519-sha256` first. `deploy/sandbox/sshd_config` accepts only the hybrid post-quantum
key exchange `mlkem768x25519-sha256` and 256-bit ciphers
(`chacha20-poly1305@openssh.com`, `aes256-gcm@openssh.com`), so a client without them cannot
connect (`ssh -o KexAlgorithms=curve25519-sha256` from `pi-roam` fails with "no matching key
exchange method found"). To read the negotiated exchange, run `sshd` at `LogLevel DEBUG1` (add
`command: ["-o", "LogLevel=DEBUG1"]` to the `sandbox` service in an override file), run **Test
connection**, and read its log:

```sh
docker compose -f deploy/compose.example.yaml logs sandbox | grep 'kex: '
```

```text
debug1: kex: algorithm: mlkem768x25519-sha256 [preauth]
debug1: kex: host key algorithm: ssh-ed25519 [preauth]
debug1: kex: client->server cipher: chacha20-poly1305@openssh.com MAC: <implicit> compression: none [preauth]
debug1: kex: server->client cipher: chacha20-poly1305@openssh.com MAC: <implicit> compression: none [preauth]
```

The key exchange is post-quantum hybrid (ML-KEM-768 with X25519). Authentication is not: OpenSSH
has no post-quantum signature algorithm, so the host key and Pi's key are Ed25519. A future
quantum attacker could not decrypt recorded sessions, but could forge a live sign-in; keep the
sandbox on the private `sandbox-net` only and never publish port `2222`.
