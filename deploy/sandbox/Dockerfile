# syntax=docker/dockerfile:1
# A credential-free machine for agents' shells, reached by Pi Roam's pi.ssh over
# the private sandbox network. Same base (Debian 13, glibc, arch) as the Pi Roam
# image, so pi-env's staged daemon and Node-based demos run here unchanged.
FROM node:26.15.1-trixie-slim

# - openssh-server: OpenSSH 10.0+ with mlkem768x25519-sha256 hybrid PQ key exchange
# - git, curl, ca-certificates: what demos need to fetch and build code through the egress proxy
RUN DEBIAN_FRONTEND=noninteractive apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        git \
        openssh-server \
    && rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_*_key* \
    && useradd --create-home --uid 1001 --shell /bin/bash agent \
    && usermod --password '*' agent \
    && install -d -o root -g root -m 0755 /etc/ssh/sandbox

COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /usr/local/sbin/sandbox-entrypoint

EXPOSE 2222
ENTRYPOINT ["/usr/local/sbin/sandbox-entrypoint"]
