// End-to-end verification of repository tooling: commit-msg hook and Pi Roam plugin scaffolding/checks/tests.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { scaffoldPlugin } from "./new-plugin.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BIN_DIR = join(ROOT, "node_modules", ".bin");

/** Runs `command` in `cwd` with a clean test-runner environment and returns exit status plus output. */
function exec(command: string, args: readonly string[], cwd: string) {
	const env = { ...process.env };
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
