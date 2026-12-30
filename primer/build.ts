import { spawnSync } from "node:child_process";
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exit } from "node:process";

const root = import.meta.dirname;
const maps = join(root, "maps");
const marker = /\{\{(?:style|map:([^}]*))\}\}/g;

function fail(message: string): never {
	console.error(message.replace(/\s+/g, " ").trim());
	exit(1);
}

const page = readFileSync(join(root, "page.html"), "utf8");
const css = readFileSync(join(root, "page.css"), "utf8");

const names = readdirSync(maps)
	.filter((file) => file.endsWith(".d2") && file !== "styles.d2")
	.map((file) => file.slice(0, -3))
	.sort();
const wanted = [...page.matchAll(marker)].flatMap((match) =>
	match[1] === undefined ? [] : [match[1]],
);

for (const name of wanted)
	if (!names.includes(name))
		fail(`Marker {{map:${name}}} has no matching map in primer/maps`);
for (const name of names)
	if (!wanted.includes(name))
		fail(`Map ${name}.d2 has no {{map:${name}}} marker in primer/page.html`);

const temp = mkdtempSync(join(tmpdir(), "primer-"));
process.on("exit", () => rmSync(temp, { recursive: true, force: true }));

function render(name: string) {
	const out = join(temp, `${name}.svg`);
	const result = spawnSync(
		"d2",
		["--layout", "elk", "--pad", "20", join(maps, `${name}.d2`), out],
		{ encoding: "utf8" },
	);
	if (result.error) fail(`Could not run d2: ${result.error.message}`);
	if (result.status !== 0) fail(`d2 failed on ${name}.d2: ${result.stderr}`);
	const svg = readFileSync(out, "utf8").replace(/^<\?xml[^>]*\?>\s*/, "");
	const tag = svg.match(/^<svg\b[^>]*>/)?.[0] ?? "";
	const width =
		tag.match(/\swidth="([\d.]+)(?:px)?"/)?.[1] ??
		tag.match(/\sviewBox="\s*\S+\s+\S+\s+([\d.]+)\s/)?.[1];
	if (!width) fail(`Could not find the width of ${name}.svg`);
	return svg.replace("<svg", () => `<svg style="max-width: ${width}px"`);
}

const svgs = new Map(names.map((name) => [name, render(name)]));

const html = page.replace(marker, (_, name?: string) =>
	name === undefined ? `<style>\n${css}</style>` : (svgs.get(name) ?? ""),
);

writeFileSync(join(root, "index.html"), html);
