# syntax=docker/dockerfile:1
FROM node:26.15.1-trixie-slim

# Install runtime dependencies:
# - ca-certificates: TLS trust store for model providers and git/npm sources
# - curl: local health/diagnostics and loopback verification
# - git: git plugin sources and pi.git backend
# - openssh-client: OpenSSH 10.0+ (>= 9.9) for mlkem768x25519-sha256 PQ KEX
# - tini: PID 1 init (reaps workers, forwards signals, and ensures pi-roam runs
#   with pid > 1 so pi-roam status/stop/apply accept its local-socket PID check)
RUN DEBIAN_FRONTEND=noninteractive apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        git \
        openssh-client \
        tini \
    && rm -rf /var/lib/apt/lists/*

# Pin @earendil-works/pi-roam to the exact version in package.json and verify
# its tarball SHA-512 integrity against bun.lock before installing.
COPY package.json bun.lock /tmp/pi-roam-install/
RUN set -eu; \
    cd /tmp/pi-roam-install; \
    PI_ROAM_VERSION="$(node -p "JSON.parse(require('node:fs').readFileSync('package.json','utf8')).devDependencies['@earendil-works/pi-roam']")"; \
    test -n "$PI_ROAM_VERSION"; \
    TARBALL="$(npm pack --silent "@earendil-works/pi-roam@${PI_ROAM_VERSION}")"; \
    node -e ' \
      const fs = require("node:fs"); \
      const crypto = require("node:crypto"); \
      const [ver, tgz] = process.argv.slice(1); \
      const lock = fs.readFileSync("bun.lock", "utf8"); \
      const esc = ver.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); \
      const re = new RegExp(`"@earendil-works/pi-roam":\\s*\\["@earendil-works/pi-roam@${esc}"[\\s\\S]*?"(sha512-[A-Za-z0-9+/=]+)"\\]`); \
      const m = lock.match(re); \
      if (!m) { console.error("Missing @earendil-works/pi-roam integrity in bun.lock"); process.exit(1); } \
      const expected = m[1]; \
      const actual = "sha512-" + crypto.createHash("sha512").update(fs.readFileSync(tgz)).digest("base64"); \
      if (actual !== expected) { console.error(`Integrity mismatch: expected ${expected}, got ${actual}`); process.exit(1); } \
      console.log(`Verified @earendil-works/pi-roam@${ver} (${actual})`); \
    ' "$PI_ROAM_VERSION" "$TARBALL"; \
    npm install --global --ignore-scripts --no-audit --no-fund --omit=dev "./${TARBALL}"; \
    cd /; \
    rm -rf /tmp/pi-roam-install /root/.npm; \
    test "$(pi-roam --version)" = "$PI_ROAM_VERSION"

# Prepare XDG and backup mount points with permissions Pi Roam enforces:
# - /data: owned by non-root user, mode 0700 (private data, state, cache)
# - /backup: owned by non-root user, mode 0700 (local folder backup target, outside /data)
# - /config/pi/server/default: owned by root, mode 0755 (read-only config mount; not group/other writable)
RUN install -d -o node -g node -m 0700 /data /backup \
    && install -d -o root -g root -m 0755 /config /config/pi/server/default /etc/pi-roam /plugins

# Bundle the loopback bridge and workspace plugins so the image is self-contained
# (deployments may still bind-mount over /plugins or /etc/pi-roam/loopback-bridge.mjs).
COPY --chown=root:root deploy/loopback-bridge.mjs /etc/pi-roam/loopback-bridge.mjs
COPY --chown=root:root package.json /plugins/package.json
COPY --chown=root:root plugins/ /plugins/plugins/

ENV XDG_CONFIG_HOME=/config \
    XDG_DATA_HOME=/data \
    XDG_STATE_HOME=/data/state \
    XDG_CACHE_HOME=/data/cache \
    NODE_COMPILE_CACHE=/data/cache/node-cli

USER node
WORKDIR /home/node

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=3 \
    CMD ["pi-roam", "status"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["pi-roam", "server"]
