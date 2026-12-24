// Bridge Pi Roam's 127.0.0.1:8799 loopback listener onto the private Compose
// network so Caddy can proxy to pi-roam:8798 without sharing a network
// namespace (which breaks `docker compose restart`) and without publishing
// Pi Roam's port on the host.

import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import net from "node:net";

const bridgePort = Number(process.env.ROAM_BRIDGE_PORT ?? 8798);
const roamPort = Number(process.env.ROAM_PORT ?? 8799);
// When set, only connections from this host name's addresses (the proxy) are
// bridged, so other containers sharing a network with pi-roam (the sandbox)
// cannot reach Pi Roam's listener.
const allowHost = process.env.ROAM_BRIDGE_ALLOW ?? "";

const child = spawn("pi-roam", ["server"], { stdio: "inherit" });

async function allowed(address) {
	if (allowHost === "") return true;
	try {
		const addresses = await lookup(allowHost, { all: true });
		return addresses.some((entry) => entry.address === address?.replace(/^::ffff:/, ""));
	} catch {
		return false;
	}
}

const server = net.createServer(async (client) => {
	client.on("error", () => client.destroy());
	client.pause();
	if (!(await allowed(client.remoteAddress))) {
		client.destroy();
		return;
	}
	if (client.destroyed) return;
	const upstream = net.connect(roamPort, "127.0.0.1");
	client.pipe(upstream);
	upstream.pipe(client);

	const destroy = () => {
		client.destroy();
		upstream.destroy();
	};
	client.on("error", destroy);
	upstream.on("error", destroy);
	client.on("close", () => upstream.destroy());
	upstream.on("close", () => client.destroy());
});

server.on("error", (err) => {
	console.error(`loopback-bridge: ${err.message}`);
	child.kill("SIGTERM");
	process.exit(1);
});

server.listen(bridgePort, "0.0.0.0");

for (const signal of ["SIGTERM", "SIGINT"]) {
	process.on(signal, () => {
		server.close();
		if (child.exitCode === null && child.signalCode === null) {
			child.kill(signal);
		}
	});
}

child.on("exit", (code, signal) => {
	server.close();
	if (code !== null) {
		process.exit(code);
	}
	process.exit(signal === "SIGTERM" || signal === "SIGINT" ? 0 : 1);
});
