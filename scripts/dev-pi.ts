// Manages a local development Pi Roam instance under `.pi-dev/` on a fixed non-default port.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BIN_DIR = join(DEFAULT_ROOT, "node_modules", ".bin");
const PI_ROAM_BIN = join(BIN_DIR, "pi-roam");

const rootDir = resolve(process.env.ROAM_DEV_ROOT ?? DEFAULT_ROOT);
const devDir = resolve(rootDir, process.env.ROAM_DEV_DIR ?? ".pi-dev");
const devPort = process.env.ROAM_DEV_PORT ?? "8899";

/** Runs `pi-roam` with inherited stdio and exits with its status on failure. */
function runPiRoam(args: readonly string[]): void {
	const result = spawnSync(process.execPath, [PI_ROAM_BIN, ...args], {
		cwd: rootDir,
		stdio: "inherit",
	});
	if (result.error !== undefined) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

/** Runs `pi-roam` capturing stdout/stderr and returns the result. */
function execPiRoam(args: readonly string[]) {
	const result = spawnSync(process.execPath, [PI_ROAM_BIN, ...args], {
		cwd: rootDir,
		encoding: "utf8",
	});
	if (result.error !== undefined) throw result.error;
	return {
		status: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
	};
}

/** Lists real paths of plugin folders under `<rootDir>/plugins/` that contain a `plugin.json`. */
function listPluginDirs(): string[] {
	const pluginsDir = join(rootDir, "plugins");
	if (!existsSync(pluginsDir)) return [];
	return readdirSync(pluginsDir, { withFileTypes: true })
		.filter(
			(entry) =>
				entry.isDirectory() &&
				!entry.name.startsWith(".") &&
				existsSync(join(pluginsDir, entry.name, "plugin.json")),
		)
		.map((entry) => realpathSync(join(pluginsDir, entry.name)))
		.sort();
}

/** Returns the set of real folder paths currently registered as plugin sources on the dev Pi. */
function registeredFolderSources(): Set<string> {
	const result = execPiRoam(["plugin", "sources", "--dir", devDir, "--json"]);
	if (result.status !== 0) {
		if (result.stderr.trim() !== "") process.stderr.write(result.stderr);
		process.exit(result.status);
	}
	const parsed = JSON.parse(result.stdout) as {
		sources?: Array<{ running?: { kind?: string; path?: string } | null }>;
	};
	const paths = new Set<string>();
	for (const item of parsed.sources ?? []) {
		if (item.running?.kind === "dir" && typeof item.running.path === "string") {
			paths.add(item.running.path);
		}
	}
	return paths;
}

/** Ensures every workspace plugin under `plugins/<name>/` is registered as a folder plugin source. */
function syncPluginSources(quietIfEmpty: boolean): void {
	const pluginDirs = listPluginDirs();
	if (pluginDirs.length === 0) {
		if (!quietIfEmpty) {
			console.log(
				"No plugins under plugins/ yet; run `task plugin:new -- <name>` then `task roam:apply` to load one.",
			);
		}
		return;
	}
	const registered = registeredFolderSources();
	for (const pluginDir of pluginDirs) {
		if (registered.has(pluginDir)) continue;
		runPiRoam(["plugin", "install", pluginDir, "--dir", devDir, "--yes"]);
	}
}

const [command] = process.argv.slice(2);

switch (command) {
	case "start":
		runPiRoam(["start", "--dir", devDir, "--port", devPort]);
		syncPluginSources(false);
		break;
	case "stop":
		runPiRoam(["stop", "--dir", devDir]);
		break;
	case "status":
		runPiRoam(["status", "--dir", devDir]);
		break;
	case "login":
		runPiRoam(["start", "--dir", devDir, "--port", devPort]);
		break;
	case "apply":
		syncPluginSources(true);
		runPiRoam(["apply", "--dir", devDir]);
		break;
	default:
		console.error("Usage: dev-pi.ts <start|stop|status|login|apply>");
		process.exit(1);
}
