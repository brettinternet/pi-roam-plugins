#!/bin/sh
# Starts sshd in the foreground. The host key lives on the root-owned
# /etc/ssh/sandbox volume, made once so Pi's trusted fingerprint survives
# restarts. Pi's public key comes from SANDBOX_AUTHORIZED_KEYS and is written to
# root-owned /run/sandbox at each start, so `agent` can change neither.
set -eu

KEY_DIR=/etc/ssh/sandbox
install -d -o root -g root -m 0755 /run/sshd /run/sandbox "$KEY_DIR"
if [ ! -f "$KEY_DIR/ssh_host_ed25519_key" ]; then
    ssh-keygen -q -t ed25519 -N '' -C sandbox -f "$KEY_DIR/ssh_host_ed25519_key"
fi
printf '%s\n' "${SANDBOX_AUTHORIZED_KEYS:-}" > /run/sandbox/authorized_keys
chmod 0644 /run/sandbox/authorized_keys

# Proxy settings for sessions (sshd passes no container environment to them).
if [ -n "${SANDBOX_PROXY:-}" ]; then
    set -- -o "SetEnv=HTTP_PROXY=$SANDBOX_PROXY HTTPS_PROXY=$SANDBOX_PROXY http_proxy=$SANDBOX_PROXY https_proxy=$SANDBOX_PROXY NO_PROXY=localhost,127.0.0.1 no_proxy=localhost,127.0.0.1" "$@"
fi

exec /usr/sbin/sshd -D -e "$@"
