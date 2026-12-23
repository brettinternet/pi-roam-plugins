// Manages a local development Pi Roam instance under `.pi-dev/` on a fixed non-default port.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const DEFAULT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BIN_DIR = join(DEFAULT_ROOT, "node_modules", ".bin");
const PI_ROAM_BIN = join(BIN_DIR, "pi-roam");

const rootDir = resolve(process.env.ROAM_DEV_ROOT ?? DEFAULT_ROOT);
const devDir = resolve(rootDir, process.env.ROAM_DEV_DIR ?? ".pi-dev");
const devPort = process.env.ROAM_DEV_PORT ?? "8899";

const PROVIDER_ENV_KEYS = [
	{ provider: "openrouter", envVar: "OPENROUTER_API_KEY" },
	{ provider: "anthropic", envVar: "ANTHROPIC_API_KEY" },
	{ provider: "openai", envVar: "OPENAI_API_KEY" },
] as const;

/** Type guard for plain JSON objects. */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Loads `.env` and `.env.local` from `rootDir` without overriding already-set `process.env` variables. */
function loadDevEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const resolved: NodeJS.ProcessEnv = { ...baseEnv };
	for (const file of [".env.local", ".env"]) {
		const envPath = join(rootDir, file);
		if (!existsSync(envPath)) continue;
		const parsed = parseEnv(readFileSync(envPath, "utf8"));
		for (const [key, value] of Object.entries(parsed)) {
			if (value !== undefined && resolved[key] === undefined) {
				resolved[key] = value;
			}
		}
	}
	return resolved;
}

/**
 * Ensures `<devDir>/models.json` (mode 0600) configures any built-in provider whose API key env var is set,
 * referencing the key via `!printenv <VAR>` so literal secrets are never written to disk.
 */
function syncModelsConfig(env: NodeJS.ProcessEnv): void {
	const active = PROVIDER_ENV_KEYS.filter(({ envVar }) => {
		const value = env[envVar];
		return typeof value === "string" && value.trim() !== "";
	});
	if (active.length === 0) return;

	mkdirSync(devDir, { recursive: true, mode: 0o700 });
	const modelsPath = join(devDir, "models.json");

	let doc: Record<string, unknown> = { providers: {} };
	let existed = false;
	if (existsSync(modelsPath)) {
		existed = true;
		try {
			const parsed: unknown = JSON.parse(readFileSync(modelsPath, "utf8"));
			if (!isRecord(parsed)) return;
			doc = parsed;
		} catch {
			// Preserve hand-edited or JSONC models.json files rather than overwriting them.
			return;
		}
	}

	const providers: Record<string, unknown> = isRecord(doc.providers) ? { ...doc.providers } : {};
	let changed = !existed || !isRecord(doc.providers);
	for (const { provider, envVar } of active) {
		const apiKey = `!printenv ${envVar}`;
		const existing = providers[provider];
		if (isRecord(existing)) {
			if (existing.apiKey === undefined) {
				providers[provider] = { ...existing, apiKey };
				changed = true;
			}
		} else {
			providers[provider] = { apiKey };
			changed = true;
		}
	}

	if (!changed) return;
	const nextDoc = { ...doc, providers };
	writeFileSync(modelsPath, `${JSON.stringify(nextDoc, null, "\t")}\n`, { encoding: "utf8", mode: 0o600 });
	chmodSync(modelsPath, 0o600);
}

/** Runs `pi-roam` with inherited stdio and exits with its status on failure. */
function runPiRoam(args: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
	const result = spawnSync(process.execPath, [PI_ROAM_BIN, ...args], {
		cwd: rootDir,
		env,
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
	case "start": {
		const devEnv = loadDevEnv();
		syncModelsConfig(devEnv);
		runPiRoam(["start", "--dir", devDir, "--port", devPort], devEnv);
		syncPluginSources(false);
		break;
	}
	case "stop":
		runPiRoam(["stop", "--dir", devDir]);
		break;
	case "status":
		runPiRoam(["status", "--dir", devDir]);
		break;
	case "login": {
		const devEnv = loadDevEnv();
		syncModelsConfig(devEnv);
		runPiRoam(["start", "--dir", devDir, "--port", devPort], devEnv);
		break;
	}
	case "apply":
		syncPluginSources(true);
		runPiRoam(["apply", "--dir", devDir]);
		break;
	default:
		console.error("Usage: dev-pi.ts <start|stop|status|login|apply>");
		process.exit(1);
}
