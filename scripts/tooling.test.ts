// End-to-end verification of repository tooling: commit-msg hook and Pi Roam plugin scaffolding/checks/tests.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { scaffoldPlugin } from "./new-plugin.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BIN_DIR = join(ROOT, "node_modules", ".bin");

/** Runs `command` in `cwd` with a clean test-runner environment and returns exit status plus output. */
function exec(command: string, args: readonly string[], cwd: string, extraEnv?: Record<string, string>) {
	const env = { ...process.env, ...extraEnv };
	delete env.NODE_TEST_CONTEXT;
	const result = spawnSync(command, args, { cwd, env, encoding: "utf8" });
	if (result.error !== undefined) throw result.error;
	return {
		status: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
	};
}

describe("check-commit-message", () => {
	const checkMessage = (text: string): number => {
		const dir = mkdtempSync(join(tmpdir(), "pi-roam-commit-msg-"));
		try {
			const file = join(dir, "COMMIT_EDITMSG");
			writeFileSync(file, text, "utf8");
			return exec(join(ROOT, "scripts", "check-commit-message"), [file], ROOT).status;
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};

	it("accepts Conventional Commits and Git-generated subjects", () => {
		assert.equal(checkMessage("feat(bookmarks): add link kind\n"), 0);
		assert.equal(checkMessage("chore!: drop old schema\n\nMigration details.\n"), 0);
		assert.equal(checkMessage("Merge branch 'main' into feat/test\n"), 0);
	});

	it("rejects non-conventional subjects, trailing periods, and missing blank lines", () => {
		assert.notEqual(checkMessage("added bookmarks\n"), 0);
		assert.notEqual(checkMessage("feat: add bookmarks.\n"), 0);
		assert.notEqual(checkMessage("feat: add bookmarks\nbody without blank line\n"), 0);
	});
});

describe("scaffoldPlugin", () => {
	it("rejects reserved namespaces and duplicate plugin folders", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-roam-scaffold-err-"));
		try {
			copyFileSync(join(ROOT, "package.json"), join(dir, "package.json"));
			assert.throws(
				() => scaffoldPlugin({ folder: "notes", name: "pi.notes", rootDir: dir }),
				/Reserved plugin name/,
			);
			assert.throws(
				() => scaffoldPlugin({ folder: "notes", name: "earendil.notes", rootDir: dir }),
				/Reserved plugin name/,
			);
			scaffoldPlugin({ folder: "notes", rootDir: dir });
			assert.throws(() => scaffoldPlugin({ folder: "notes", rootDir: dir }), /already exists/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("produces plugins that pass pi-roam plugin check, tsc, biome, server tests, and page stand-in tests", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-roam-scaffold-e2e-"));
		try {
			copyFileSync(join(ROOT, "package.json"), join(dir, "package.json"));
			copyFileSync(join(ROOT, "tsconfig.json"), join(dir, "tsconfig.json"));
			copyFileSync(join(ROOT, "biome.json"), join(dir, "biome.json"));
			copyFileSync(join(ROOT, ".gitignore"), join(dir, ".gitignore"));
			symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");

			scaffoldPlugin({
				folder: "notes",
				title: "Notes",
				description: "Quick counter notes for verifying the plugin template.",
				rootDir: dir,
			});

			// 1. pi-roam plugin check on single-plugin workspace: zero errors and zero warnings.
			const checkOne = exec(process.execPath, [join(BIN_DIR, "pi-roam"), "plugin", "check", "--json", "."], dir);
			assert.equal(checkOne.status, 0, `${checkOne.stdout}\n${checkOne.stderr}`);
			assert.deepEqual(JSON.parse(checkOne.stdout), [], "expected zero findings for one plugin");

			// 2. Add a second plugin and verify Layout E multi-plugin discovery has zero errors/warnings.
			scaffoldPlugin({
				folder: "polls",
				title: "Polls",
				description: "Quick polls for verifying multi-plugin discovery.",
				rootDir: dir,
			});
			const checkTwo = exec(process.execPath, [join(BIN_DIR, "pi-roam"), "plugin", "check", "--json", "."], dir);
			assert.equal(checkTwo.status, 0, `${checkTwo.stdout}\n${checkTwo.stderr}`);
			assert.deepEqual(JSON.parse(checkTwo.stdout), [], "expected zero findings for two plugins");

			// 3. TypeScript check across the workspace plugins.
			const tsc = exec(join(BIN_DIR, "tsc"), ["-p", "."], dir);
			assert.equal(tsc.status, 0, `${tsc.stdout}\n${tsc.stderr}`);

			// 4. Biome check (strict, error on warnings) across the scaffolded plugins.
			const biome = exec(join(BIN_DIR, "biome"), ["check", "--error-on-warnings", "plugins"], dir);
			assert.equal(biome.status, 0, `${biome.stdout}\n${biome.stderr}`);

			// 5. Server tests using Pi Roam's register hook and kindServer.
			const serverTest = exec(
				process.execPath,
				[
					"--disable-warning=ExperimentalWarning",
					"--import",
					"@earendil-works/pi-roam/v1/testing/register",
					"--test",
					"--test-timeout=120000",
					"./plugins/notes/test/server.test.ts",
				],
				dir,
			);
			assert.equal(serverTest.status, 0, `${serverTest.stdout}\n${serverTest.stderr}`);
			assert.match(serverTest.stdout, /ℹ pass 2/, serverTest.stdout);

			// 6. Page stand-in tests using Pi Roam's page testing register (jsdom + React + Elanor).
			const pageTest = exec(
				process.execPath,
				[
					"--disable-warning=ExperimentalWarning",
					"--import",
					"@earendil-works/pi-roam/v1/testing/page",
					"--test",
					"--test-timeout=120000",
					"--test-force-exit",
					"./plugins/notes/test/notes-view.test.tsx",
				],
				dir,
			);
			assert.equal(pageTest.status, 0, `${pageTest.stdout}\n${pageTest.stderr}`);
			assert.match(pageTest.stdout, /ℹ pass 2/, pageTest.stdout);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("dev-pi", () => {
	it("starts, registers workspace plugins, hot-reloads edits without restart, prints owner links, and stops cleanly", () => {
		const baseDir = mkdtempSync(join(tmpdir(), "pi-roam-dev-pi-"));
		const repoDir = join(baseDir, "repo");
		const devDir = join(baseDir, "pi-dev");
		const devPiScript = join(ROOT, "scripts", "dev-pi.ts");
		const env = {
			ROAM_DEV_ROOT: repoDir,
			ROAM_DEV_DIR: devDir,
			ROAM_DEV_PORT: "0",
		};
		const runDevPi = (subcommand: string) =>
			exec(process.execPath, ["--disable-warning=ExperimentalWarning", devPiScript, subcommand], ROOT, env);

		try {
			mkdirSync(repoDir);
			copyFileSync(join(ROOT, "package.json"), join(repoDir, "package.json"));
			symlinkSync(join(ROOT, "node_modules"), join(repoDir, "node_modules"), "dir");
			scaffoldPlugin({
				folder: "sample",
				title: "Sample",
				description: "Sample plugin for dev Pi verification.",
				rootDir: repoDir,
			});

			// 1. Start dev Pi and register plugins/sample as a folder plugin source.
			const started = runDevPi("start");
			assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
			assert.match(started.stdout, /\/_pi-roam\/sign-in\/owner\/#/, started.stdout);

			// 2. Status reports running with a pid and data directory under devDir.
			const running = runDevPi("status");
			assert.equal(running.status, 0, `${running.stdout}\n${running.stderr}`);
			assert.match(running.stdout, /^running\b/, running.stdout);
			const pidBefore = running.stdout.match(/^\s*pid\s+(\d+)/m)?.[1];
			assert.ok(pidBefore, `expected pid in status output:\n${running.stdout}`);

			// 3. plugin sources --json lists the checkout's plugin folder.
			const sources = exec(
				process.execPath,
				[join(BIN_DIR, "pi-roam"), "plugin", "sources", "--dir", devDir, "--json"],
				ROOT,
			);
			assert.equal(sources.status, 0, `${sources.stdout}\n${sources.stderr}`);
			const parsed = JSON.parse(sources.stdout) as {
				sources: Array<{ running?: { kind?: string; path?: string } | null }>;
			};
			const expectedPath = realpathSync(join(repoDir, "plugins", "sample"));
			assert.ok(
				parsed.sources.some((entry) => entry.running?.kind === "dir" && entry.running.path === expectedPath),
				`expected ${expectedPath} in plugin sources:\n${sources.stdout}`,
			);

			// 4. Edit plugin view text and apply without restarting the server.
			const messagesPath = join(repoDir, "plugins", "sample", "messages.ts");
			writeFileSync(messagesPath, readFileSync(messagesPath, "utf8").replace("Sample", "Sample Reloaded"), "utf8");
			const applied = runDevPi("apply");
			assert.equal(applied.status, 0, `${applied.stdout}\n${applied.stderr}`);
			assert.match(applied.stdout, /applied/, applied.stdout);

			const afterApply = runDevPi("status");
			assert.equal(afterApply.status, 0, `${afterApply.stdout}\n${afterApply.stderr}`);
			const pidAfter = afterApply.stdout.match(/^\s*pid\s+(\d+)/m)?.[1];
			assert.equal(pidAfter, pidBefore, "apply should reload without restarting the server");

			// 5. login prints a fresh owner link against the running dev Pi.
			const login = runDevPi("login");
			assert.equal(login.status, 0, `${login.stdout}\n${login.stderr}`);
			assert.match(login.stdout, /\/_pi-roam\/sign-in\/owner\/#/, login.stdout);

			// 6. stop shuts down the server and status reports not running.
			const stopped = runDevPi("stop");
			assert.equal(stopped.status, 0, `${stopped.stdout}\n${stopped.stderr}`);
			const statusAfterStop = runDevPi("status");
			assert.notEqual(statusAfterStop.status, 0, "status should exit non-zero when stopped");
			assert.match(statusAfterStop.stdout, /^not running\b/, statusAfterStop.stdout);
		} finally {
			runDevPi("stop");
			rmSync(baseDir, { recursive: true, force: true });
		}
	});

	it("loads .env.local into dev Pi and writes models.json with !printenv references that pass config check", () => {
		const baseDir = mkdtempSync(join(tmpdir(), "pi-roam-dev-env-"));
		const repoDir = join(baseDir, "repo");
		const devDir = join(baseDir, "pi-dev");
		const devPiScript = join(ROOT, "scripts", "dev-pi.ts");
		const openRouterPlaceholder = "placeholder-openrouter-value";
		const openAiPlaceholder = "placeholder-openai-value";
		const env: Record<string, string> = {
			ROAM_DEV_ROOT: repoDir,
			ROAM_DEV_DIR: devDir,
			ROAM_DEV_PORT: "0",
			OPENROUTER_API_KEY: "",
			ANTHROPIC_API_KEY: "",
			OPENAI_API_KEY: "",
		};
		const runDevPi = (subcommand: string, extraEnv?: Record<string, string>) => {
			const mergedEnv = { ...process.env, ...env, ...extraEnv };
			delete mergedEnv.NODE_TEST_CONTEXT;
			for (const key of ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) {
				if (mergedEnv[key] === "") delete mergedEnv[key];
			}
			const result = spawnSync(
				process.execPath,
				["--disable-warning=ExperimentalWarning", devPiScript, subcommand],
				{ cwd: ROOT, env: mergedEnv, encoding: "utf8" },
			);
			if (result.error !== undefined) throw result.error;
			return {
				status: result.status ?? 1,
				stdout: result.stdout ?? "",
				stderr: result.stderr ?? "",
			};
		};

		try {
			mkdirSync(repoDir);
			copyFileSync(join(ROOT, "package.json"), join(repoDir, "package.json"));
			symlinkSync(join(ROOT, "node_modules"), join(repoDir, "node_modules"), "dir");
			writeFileSync(
				join(repoDir, ".env.local"),
				`OPENROUTER_API_KEY=${openRouterPlaceholder}\nOPENAI_API_KEY=${openAiPlaceholder}\n`,
				"utf8",
			);

			const started = runDevPi("start");
			assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);

			const modelsPath = join(devDir, "models.json");
			const rawModels = readFileSync(modelsPath, "utf8");
			assert.equal(
				rawModels.includes(openRouterPlaceholder),
				false,
				"models.json must never contain literal OPENROUTER_API_KEY",
			);
			assert.equal(
				rawModels.includes(openAiPlaceholder),
				false,
				"models.json must never contain literal OPENAI_API_KEY",
			);
			assert.equal(statSync(modelsPath).mode & 0o777, 0o600, "models.json should have mode 0600");

			const parsed = JSON.parse(rawModels) as {
				providers: Record<string, { apiKey?: string }>;
			};
			assert.deepEqual(parsed, {
				providers: {
					openrouter: { apiKey: "!printenv OPENROUTER_API_KEY" },
					openai: { apiKey: "!printenv OPENAI_API_KEY" },
				},
			});

			const configCheck = exec(
				process.execPath,
				[join(BIN_DIR, "pi-roam"), "config", "check", "--dir", devDir],
				ROOT,
			);
			assert.equal(configCheck.status, 0, `${configCheck.stdout}\n${configCheck.stderr}`);
		} finally {
			runDevPi("stop");
			rmSync(baseDir, { recursive: true, force: true });
		}
	});
});
