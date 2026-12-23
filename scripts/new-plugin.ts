// Scaffolds a new Pi Roam plugin workspace package under `plugins/<folder>/` following Pi Roam's Layout E conventions.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_NAMESPACE = "brettinternet";
const FOLDER_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const PLUGIN_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)+$/;

export type ScaffoldOptions = {
	readonly folder: string;
	readonly name?: string;
	readonly title?: string;
	readonly description?: string;
	readonly rootDir?: string;
	readonly piRoamVersion?: string;
};

export type ScaffoldResult = {
	readonly dir: string;
	readonly pluginName: string;
	readonly packageName: string;
};

/** Reads the pinned `@earendil-works/pi-roam` version from the repository root `package.json`. */
function readPinnedPiRoamVersion(rootDir: string): string {
	const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as {
		devDependencies?: Record<string, string>;
	};
	const version = pkg.devDependencies?.["@earendil-works/pi-roam"];
	if (version === undefined)
		throw new Error("root package.json is missing devDependencies['@earendil-works/pi-roam']");
	return version;
}

/** Converts a kebab-case folder name (`reading-list`) to camelCase (`readingList`). */
function toCamel(value: string): string {
	return value.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

/** Converts a kebab-case folder name (`reading-list`) to Title Case (`Reading List`). */
function toTitle(value: string): string {
	return value
		.split("-")
		.map((part) => (part.length === 0 ? part : part[0]!.toUpperCase() + part.slice(1)))
		.join(" ");
}

/** Creates a complete, check- and test-ready Pi Roam plugin under `<rootDir>/plugins/<folder>/`. */
export function scaffoldPlugin(options: ScaffoldOptions): ScaffoldResult {
	const rootDir = resolve(options.rootDir ?? ROOT);
	const folder = options.folder.trim();
	if (!FOLDER_PATTERN.test(folder)) {
		throw new Error(`Invalid plugin folder "${folder}": use lowercase letters, digits, and single hyphens`);
	}

	const pluginName = (options.name ?? `${DEFAULT_NAMESPACE}.${folder}`).trim();
	if (!PLUGIN_NAME_PATTERN.test(pluginName)) {
		throw new Error(`Invalid plugin name "${pluginName}": use dot-separated kebab-case parts (e.g. acme.bookmarks)`);
	}
	if (pluginName.startsWith("pi.") || pluginName.startsWith("earendil.")) {
		throw new Error(`Reserved plugin name "${pluginName}": pi.* and earendil.* are reserved for Pi Roam`);
	}

	const dir = join(rootDir, "plugins", folder);
	if (existsSync(dir)) {
		throw new Error(`Plugin folder already exists: ${dir}`);
	}

	const title = (options.title ?? toTitle(folder)).trim();
	const description = (options.description ?? `${title} plugin for Pi Roam.`).trim();
	const piRoamVersion = options.piRoamVersion ?? readPinnedPiRoamVersion(rootDir);
	const packageName = `@${DEFAULT_NAMESPACE}/pi-roam-${folder}`;
	const varPrefix = toCamel(folder);
	const pluginVar = `${varPrefix}Plugin`;

	mkdirSync(join(dir, "test"), { recursive: true });

	const files: Readonly<Record<string, string>> = {
		"package.json": `${JSON.stringify(
			{
				name: packageName,
				version: "0.1.0",
				description,
				keywords: ["pi-roam-plugin"],
				license: "MIT",
				type: "module",
				repository: {
					type: "git",
					url: "git+https://github.com/brettinternet/pi-roam-plugins.git",
					directory: `plugins/${folder}`,
				},
				exports: {
					"./contract": "./contract.ts",
				},
				engines: {
					node: ">=26.15.1",
				},
				peerDependencies: {
					"@earendil-works/pi-roam": `^${piRoamVersion}`,
				},
				devDependencies: {
					"@earendil-works/pi-roam": piRoamVersion,
				},
			},
			null,
			"\t",
		)}\n`,

		"plugin.json": `${JSON.stringify(
			{
				$schema: "https://pi.dev/schemas/pi-roam-plugin.schema.json",
				name: pluginName,
				version: "0.1.0",
				title,
				description,
			},
			null,
			"\t",
		)}\n`,

		"tsconfig.json": `{
	"extends": "@earendil-works/pi-roam/tsconfig.plugin.json",
	"include": ["*.ts", "*.tsx", "test/**/*"]
}
`,

		"plugin.ts": `// Declares the plugin's name maker so every facet and contract shares one namespace without import cycles.

import { plugin } from "@earendil-works/pi-roam/v1";

/** Maker of every name declared by ${pluginName}. */
export const ${pluginVar} = plugin("${pluginName}");
`,

		"messages.ts": `// User-facing texts for ${pluginName}.

import { ${pluginVar} } from "./plugin.ts";

export const messages = ${pluginVar}.messages({
	en: {
		kindTitle: ${JSON.stringify(title)},
		view: "Count",
		tickRead: "Read",
		tickWrite: "Count",
		increment: "+1",
	},
});
`,

		"contract.ts": `// Public contract for ${pluginName}: data and schemas shared across facets and other plugins.

import { editor, int, method, participant, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { ${pluginVar} } from "./plugin.ts";

/** Main view id for the starter counter kind. */
export const CounterView = ${pluginVar}.view("counter");

/** Starter kind: a counter with read and write ticks. */
export const CounterKind = ${pluginVar}.thing("counter", {
	version: 1,
	make: { atLeast: editor },
	state: { count: int() },
	methods: {
		/** Adds one to the count. */
		increment: method(),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["count"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "increment"], atLeast: participant },
	},
});
`,

		"server.ts": `// Server facet for ${pluginName}: registers kinds and stores state per thing.

import { defineFacet, int } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CounterKind } from "./contract.ts";
import { ${pluginVar} } from "./plugin.ts";

/** Persisted count per thing, retired automatically when the thing is deleted. */
const Count = ${pluginVar}.thingValue(CounterKind, "count", { version: 1, schema: int(), empty: 0 });

export default defineFacet((host) => {
	thingServer(host, CounterKind, {
		values: [Count],
		implement: ({ thing, self }) => {
			const count = Count.at(self, thing);
			return {
				count: () => count.value,
				increment: (ctx) => count.update((n) => n + 1, ctx),
			};
		},
	});
});
`,

		"web.tsx": `// Page facet for ${pluginName}: registers views, icons, and translations.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ErrorLine,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CounterKind, CounterView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, CounterKind, {
		title: messages.message("kindTitle"),
		icon: AddIcon,
		views: [
			{ id: CounterView, title: messages.message("view"), area: "main", component: CounterScreen, read: ["count"] },
		],
	});
	self.contribute(Translations, messages.translations);
});

/** Displays the current count and an increment button when write is granted. */
function CounterScreen({ held }: ThingViewProps<typeof CounterKind, ["count"]>) {
	const { count } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	return (
		<Stack gap="small">
			<Text data-counter-count={count}>{count}</Text>
			{write !== undefined && (
				<Button
					data-counter-increment
					pending={action.pending}
					onClick={() => action.run((ctx) => write.increment(ctx))}
				>
					{t("increment")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
`,

		"README.md": `# ${title}

${description}

## Development

\`\`\`sh
task check
task test:server -- ${folder}
task test:page -- ${folder}
\`\`\`
`,

		"CHANGELOG.md": `## [0.1.0]

### Added

- Initial starter plugin scaffold.
`,

		"test/server.test.ts": `// Server tests for ${pluginName} using Pi Roam's kindServer harness.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CounterKind } from "../contract.ts";
import { ${pluginVar} } from "../plugin.ts";
import serverFacet from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof CounterKind>;
beforeEach(async () => {
	k = await kindServer({ name: ${pluginVar}.name, root: ROOT, server: serverFacet }, CounterKind, context);
});
afterEach(() => k.close());

it("increments for a Participant (Write)", async () => {
	const ann = await k.person("Ann");
	const counter = await k.thingIn(k.pi);
	await k.role(k.pi, counter, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, counter, async (ref, ctx) => {
		await ref.increment!(ctx);
		await ref.increment!(ctx);
		await until(ref.count!, (count) => count === 2, within("the count", ctx));
	});
});

it("lets a Viewer read the count, not increment it", async () => {
	const ann = await k.person("Ann");
	const counter = await k.thingIn(k.pi);
	await k.role(k.pi, counter, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, counter, async (ref, ctx) => {
		assert.equal(ref.increment, undefined);
		await until(ref.count!, (count) => count === 0, within("the count", ctx));
	});
});
`,

		[`test/${folder}-view.test.tsx`]: `// Page stand-in tests for ${pluginName} using /v1/testing/page.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { CounterKind, CounterView } from "../contract.ts";
import webFacet from "../web.tsx";

const pi = ids.workspace("pi");
const FULL = { namespace: "${pluginName}", key: "full", params: [] };
const counter = ids.thing("c1", CounterKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let refusing = false;

beforeEach(async () => {
	refusing = false;
	const count = standInValue<number>(0);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: counter, kind: CounterKind.name, name: ${JSON.stringify(title)}, ticks: ["read", "write"] }],
			},
			serve: [
				standIn(CounterKind, ({ self }) => ({
					count: () => count.watch(self),
					increment: async () => {
						if (refusing) throw invalid("args", "${pluginName}: full", { message: FULL });
						count.set(count.value + 1);
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "${pluginName}", facet: webFacet }],
			address: \`/w/\${pi}/t/\${counter}?view=\${CounterView}\`,
		},
		context,
	);
	page.render(<Page />);
});

afterEach(() => page.close(context));

it("counts with Write, shows the count with Read alone, and hides without a tick", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "+1" }));
	await page.screen.findByText("1");
	page.behavior.setTicks(counter, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "+1" }) === null));
	page.behavior.setTicks(counter, []);
	await waitFor(() => assert.ok(page.screen.queryByText("1") === null));
	assert.deepEqual(page.errors, []);
});

it("renders a server refusal on the kit error line", async () => {
	refusing = true;
	await page.user.click(await page.screen.findByRole("button", { name: "+1" }));
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]") !== null));
	assert.equal(document.querySelector("[data-counter-count]")?.textContent, "0");
});
`,
	};

	for (const [relativePath, content] of Object.entries(files)) {
		writeFileSync(join(dir, relativePath), content, "utf8");
	}

	return { dir, pluginName, packageName };
}

function main(): void {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			name: { type: "string" },
			title: { type: "string" },
			description: { type: "string" },
			help: { type: "boolean", short: "h" },
		},
	});

	if (values.help === true || positionals.length === 0) {
		console.log(`Usage: task plugin:new -- <folder> [--name <plugin.name>] [--title <text>] [--description <text>]

Examples:
  task plugin:new -- bookmarks --title "Bookmarks" --description "Save links in a workspace."
  task plugin:new -- notes --name brettinternet.notes`);
		process.exit(values.help === true ? 0 : 1);
	}

	const result = scaffoldPlugin({
		folder: positionals[0]!,
		...(values.name !== undefined ? { name: values.name } : {}),
		...(values.title !== undefined ? { title: values.title } : {}),
		...(values.description !== undefined ? { description: values.description } : {}),
	});

	console.log(`Created ${result.pluginName} (${result.packageName}) at ${result.dir}`);
	console.log("Next steps:");
	console.log("  bun install --ignore-scripts");
	console.log("  task fix && task check && task test");
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main();
}
