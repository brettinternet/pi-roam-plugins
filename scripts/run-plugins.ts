// Runs workspace checks and Node 26 plugin tests across `plugins/*`, supporting zero, one, or many plugins.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PLUGINS_DIR = join(ROOT, "plugins");
const SCRIPTS_DIR = join(ROOT, "scripts");
const BIN_DIR = join(ROOT, "node_modules", ".bin");

/** Runs `command` with `args` from the repo root, exiting with its status on failure. */
function run(command: string, args: readonly string[]): void {
	const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit" });
	if (result.error !== undefined) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

/** Lists plugin folder names under `plugins/` that contain a `plugin.json`. */
function listPlugins(): string[] {
	if (!existsSync(PLUGINS_DIR)) return [];
	return readdirSync(PLUGINS_DIR, { withFileTypes: true })
		.filter(
			(entry) =>
				entry.isDirectory() &&
				!entry.name.startsWith(".") &&
				existsSync(join(PLUGINS_DIR, entry.name, "plugin.json")),
		)
		.map((entry) => entry.name)
		.sort();
}

/** Collects repo-relative `./`-prefixed paths below `dir` whose names end with `suffix`, sorted. */
function collectFiles(dir: string, suffix: string): string[] {
	if (!existsSync(dir)) return [];
	const found: string[] = [];
	const walk = (at: string): void => {
		for (const entry of readdirSync(at, { withFileTypes: true })) {
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			const full = join(at, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.isFile() && entry.name.endsWith(suffix)) {
				found.push(`./${relative(ROOT, full).split(sep).join("/")}`);
			}
		}
	};
	walk(dir);
	return found.sort();
}

/** Resolves the target plugin directories (all plugins, or the single named plugin). */
function targetPlugins(filter: string | undefined): string[] {
	const all = listPlugins();
	if (filter === undefined) return all;
	if (!all.includes(filter)) {
		console.error(`Unknown plugin "${filter}". Available plugins: ${all.length > 0 ? all.join(", ") : "(none)"}`);
		process.exit(1);
	}
	return [filter];
}

function runCheck(): void {
	run(join(BIN_DIR, "tsc"), ["-p", "."]);
	run(join(BIN_DIR, "biome"), ["check", "--error-on-warnings", "."]);
	const plugins = listPlugins();
	if (plugins.length === 0) {
		console.log("No plugins under plugins/ yet; skipping pi-roam plugin check.");
		return;
	}
	run(process.execPath, [join(BIN_DIR, "pi-roam"), "plugin", "check", "."]);
}

function runServerTests(filter: string | undefined): void {
	const files = targetPlugins(filter).flatMap((name) => collectFiles(join(PLUGINS_DIR, name, "test"), ".test.ts"));
	if (files.length === 0) {
		console.log("No plugin server tests found.");
		return;
	}
	run(process.execPath, [
		"--disable-warning=ExperimentalWarning",
		"--import",
		"@earendil-works/pi-roam/v1/testing/register",
		"--test",
		"--test-timeout=120000",
		...files,
	]);
}

function runPageTests(filter: string | undefined): void {
	const files = targetPlugins(filter).flatMap((name) => collectFiles(join(PLUGINS_DIR, name, "test"), ".test.tsx"));
	if (files.length === 0) {
		console.log("No plugin page tests found.");
		return;
	}
	run(process.execPath, [
		"--disable-warning=ExperimentalWarning",
		"--import",
		"@earendil-works/pi-roam/v1/testing/page",
		"--test",
		"--test-timeout=120000",
		"--test-force-exit",
		...files,
	]);
}

function runToolingTests(): void {
	const files = collectFiles(SCRIPTS_DIR, ".test.ts");
	if (files.length === 0) {
		console.log("No tooling tests found.");
		return;
	}
	run(process.execPath, ["--disable-warning=ExperimentalWarning", "--test", "--test-timeout=120000", ...files]);
}

const [command, filter] = process.argv.slice(2);

switch (command) {
	case "check":
		runCheck();
		break;
	case "test":
		runServerTests(filter);
		runPageTests(filter);
		if (filter === undefined) runToolingTests();
		break;
	case "test:server":
		runServerTests(filter);
		break;
	case "test:page":
		runPageTests(filter);
		break;
	case "test:tooling":
		runToolingTests();
		break;
	default:
		console.error("Usage: run-plugins.ts <check|test|test:server|test:page|test:tooling> [plugin]");
		process.exit(1);
}
