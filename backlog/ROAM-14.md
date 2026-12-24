---
id: ROAM-14
title: Move agent shells to a credential-free sandbox machine
status: in-progress
labels: [deploy, multiplayer]
created: 2026-12-23T05:17:34Z
updated: 2026-12-24T20:10:06Z
---

### Why

In one container the server, its plugins, the session workers and the agent's shell
run as one OS user beside the secrets vault and sign-in tokens. Roam declares the data
directory hidden from agents, but nothing at the OS level was verified to stop a shell
reading it. The multiplayer demos want agents that can build things, which needs a
shell somewhere safe.

### Scope

- A second container holding no credentials (with `sshd` and glibc/arch compatible
  with Pi Roam's staged `pi-env` daemon), added to the Pi as an SSH host machine. With
  Work on it, the agents' tools, terminals and files run there.
- Disable both `pi.tools.coding` and `pi.terminals.tools` at Global (or remove agents'
  Work on `This device` / disable `This device` at Global), so no session gets a shell
  or terminal in the server container. The demo place works on the sandbox machine.
- Add the sandbox to `deploy/compose.example.yaml` on a private network, with egress
  restricted to what demos need.
- First establish the baseline: with coding tools on for This device, can an agent's
  bash read the data directory? Record the answer in `docs/findings.md`.

### Post-quantum transport

`pi.ssh` spawns the container's system `ssh` binary (`plugins/ssh/master.ts`). Check
which SSH key exchange it negotiates with the sandbox (OpenSSH 9.9+ in the ROAM-3
image supports and defaults to `mlkem768x25519-sha256`). If it cannot do a hybrid
post-quantum exchange, record that in `docs/deploy.md` and keep the link on a private
container network only.

### References

- Roam `plugins/ssh/README.md`, `plugins/environments/README.md`
- Roam `plugins/tools/README.md` (Disable here), `plugins/terminals/README.md`

## Acceptance criteria

- [x] The baseline is recorded in docs/findings.md: whether bash on This device can read the Pi data directory. Verify: with coding tools on in a test session, ask the agent to list the data directory and record the result
  Evidence: Live roam14 compose stack (90eca25 config): switched Global Coding tools > Run commands on, asked an agent in a no-project session on This device to use only bash: hostname; id; ls -la /data/pi/pis/default/server; node:sqlite readOnly open of store.sqlite. Result: ran in pi-roam container as uid=1000(node), listed store.sqlite/search.sqlite/memory-fts.sqlite (+WAL), opened store.sqlite ({ n: 173 } sqlite_master rows); a terminal showed the same. Answer YES recorded in docs/findings.md section 9 "Agent shell on This device". Switch restored off afterward.
- [x] The sandbox container is an SSH host machine of the Pi and Test connection passes every step. Verify: run Test connection in its Settings
  Evidence: Global Settings > New here > SSH host: Host sandbox, Port 2222, User agent, Pi's key (public key supplied via ROAM_SANDBOX_AUTHORIZED_KEYS). Test connection showed first-contact fingerprint ssh-ed25519 SHA256:P0Vy... matching docker exec sandbox ssh-keygen -lf /etc/ssh/sandbox/ssh_host_ed25519_key.pub; after Trust this key all four steps passed: Reach the host (172.24.0.4:2222), Host key (matches trusted), Sign in, Pi on the host (linux aarch64, /home/agent, 1 ms). Made; Status: Ready. Re-ran Test connection from the host Settings on the final image (ML-KEM-only kex, trimmed caps): all four steps passed again.
- [x] A session in the demo place runs its commands in the sandbox. Verify: ask the agent for hostname and id and compare with docker exec on both containers
  Evidence: Demo project (folder ~/demo on agent@sandbox; This device Disable here; Coding+Terminal tools Override here all on). Final-image session: bash "hostname; id; pwd" -> 2759810fb353 / uid=1001(agent) / /home/agent/demo; docker exec roam14-sandbox-1 hostname -> 2759810fb353, docker exec -u agent sandbox id -> uid=1001(agent); docker exec roam14-pi-roam-1 hostname -> 9ed76ccf8c90 (uid=1000 node). Terminal tool open in demo session also printed the sandbox hostname and agent; npm view left-pad version -> 1.3.0 through egress proxy; pi__control__plugins refused ("need Work on This device").
- [x] No session gets a shell or terminal on This device. Verify: a session outside the demo place has neither bash nor terminal__* tools, and both pi.tools.coding and pi.terminals.tools (or This device) are disabled at Global
  Evidence: deploy/config/pi.json kinds["pi.tools.coding"].value.disabled = read,write,edit,bash,manage (pi-roam config check: applied, exit 0); Global Settings shows Coding tools "Default from pi.json: disabled" with all 5 switches off, and Terminal tools all 7 switches off (set in Settings: terminal tools take no pi.json value, documented in docs/deploy.md). New no-project session on This device: direct tools = codemode, handoff only; codemode Object.keys(tools).filter(/^(bash|read|write|edit)$|terminals|tools__coding/) -> []. Demo place additionally disables This device.
- [x] The sandbox holds no credentials. Verify: docker exec SANDBOX env and a search of its filesystem show no token, key or Pi data directory
  Evidence: docker exec roam14-sandbox-1 env -> PATH, HOSTNAME, SANDBOX_AUTHORIZED_KEYS (Pi public key), SANDBOX_PROXY, NODE_VERSION, HOME only. find / (pruning /proc /sys /usr /etc/ssl) for *token* *secret* *.pem *.key id_* *_key authorized_keys known_hosts *.sqlite* .netrc .git-credentials models.json auth.json pis -> only /etc/ssh/sandbox/ssh_host_ed25519_key (sshd host key, root 0600, unreadable by agent) and authorized_keys (public). /data /config /run/secrets /backup absent. grep -rIlE "sk-ant-|sk-or-|BEGIN .*PRIVATE KEY" as agent over / (excl proc,sys,usr) -> no match; as root over /etc /home /root /run /tmp /var -> host key only. /home/agent holds demo/ and pi-env daemon only.
- [x] docs/deploy.md records the SSH key exchange negotiated with the sandbox and whether it is post-quantum hybrid. Verify: read the server-side sshd debug log for the kex line
  Evidence: sshd_config KexAlgorithms mlkem768x25519-sha256 only, Ciphers chacha20-poly1305/aes256-gcm. Sandbox run with -o LogLevel=DEBUG1, Test connection, docker compose logs sandbox | grep "kex: " -> 11x "kex: algorithm: mlkem768x25519-sha256", "host key algorithm: ssh-ed25519", "cipher: chacha20-poly1305@openssh.com" both directions (client and server OpenSSH_10.0p2). ssh -o KexAlgorithms=curve25519-sha256 from pi-roam -> "no matching key exchange method found". Recorded in docs/deploy.md "Post-quantum SSH transport": kex is PQ hybrid; authentication is Ed25519 (no PQ signature in OpenSSH), so the link stays on internal sandbox-net with 2222 unpublished.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci exited 0 on merged main commit 144d3b6 (security: 0 leaks; check:code: clean, no findings; check:scripts + check:format clean; test:server 27 pass / 1 browser-gated skip / 0 fail; test:page 7/7 pass; test:tooling 6/6 pass); independent Verify: PASS @ 90eca25
- [x] Every checked acceptance criterion has evidence naming the verification command and its result
  Evidence: AC #1-#6 each name the verification command or UI step and its observed result.
- [x] No test was deleted, skipped, or weakened
  Evidence: git show 90eca25 --stat: no test files touched.
- [x] User-visible behavior changes are reflected in README.md or docs/ in the same change
  Evidence: docs/deploy.md "Agent sandbox machine" (architecture, set up, verify, PQ transport), pi.json description updated, docs/findings.md section 9, README Deploy paragraph.
- [x] No hostname, domain, token, or other private value is committed; examples use placeholders such as roam.example.com
  Evidence: git show 90eca25 | grep for the test public key, container IDs, and personal hosts -> none; docs use ssh-ed25519 AAAA... placeholder and roam.example.com; lefthook betterleaks: no leaks found.

## Notes

Unblocked from ROAM-5: ROAM-5's deploy/compose.example.yaml and docs/deploy.md are already merged on main (34bc0fc); ROAM-5 remains open only for live homelab AC #6, which ROAM-14 does not require.
