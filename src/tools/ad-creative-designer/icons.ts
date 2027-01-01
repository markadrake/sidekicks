import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpError } from "../../server/tool.ts";
import { longestEdge } from "./client/platforms.ts";
import type { components } from "./generated/api.d.ts";

type Schemas = components["schemas"];
type Source = Schemas["IconSearch"]["source"];
type IconNode = [tag: string, attributes: Record<string, unknown>][];
type Entry = {
	info: Schemas["Icon"];
	keys: string[];
	variants: string[];
	svg(variant: string): string;
};

const indexes = new Map<Source, Promise<Map<string, Entry>>>();

const keyOf = (text: string) => text.toLowerCase().replace(/[\s._-]+/g, "");

const capitalized = (word: string) =>
	word.charAt(0).toUpperCase() + word.slice(1);

function sized(svg: string): string {
	return svg.replace(/<svg\b[^>]*>/, (root) => {
		const attribute = (name: string) =>
			new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(root)?.[1];
		const box = attribute("viewBox")
			?.trim()
			.split(/[\s,]+/)
			.map(Number);
		const width = Number.parseFloat(attribute("width") ?? "");
		const height = Number.parseFloat(attribute("height") ?? "");
		const ratio = (box ? box[2]! / box[3]! : width / height) || 1;
		const across = ratio >= 1 ? longestEdge : Math.round(longestEdge * ratio);
		const down = ratio >= 1 ? Math.round(longestEdge / ratio) : longestEdge;
		const added = [
			`width="${Math.max(1, across)}"`,
			`height="${Math.max(1, down)}"`,
		];
		if (!box && width && height) added.push(`viewBox="0 0 ${width} ${height}"`);
		if (attribute("xmlns") === undefined)
			added.push('xmlns="http://www.w3.org/2000/svg"');
		const bare = root.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/g, "");
		return bare.replace("<svg", `<svg ${added.join(" ")}`);
	});
}

function lucideSvg(node: IconNode): string {
	const shapes = node
		.map(([tag, attributes]) => {
			const written = Object.entries(attributes)
				.map(([name, value]) => `${name}="${value}"`)
				.join(" ");
			return `<${tag} ${written}/>`;
		})
		.join("");
	return sized(
		`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`,
	);
}

async function lucideEntries(): Promise<Entry[]> {
	const { icons } = await import("lucide");
	const nodes = icons as unknown as Record<string, IconNode>;
	const otherNames = new Map<IconNode, string[]>();
	for (const [name, node] of Object.entries(nodes))
		otherNames.set(node, [...(otherNames.get(node) ?? []), name]);
	const folder = join(
		dirname(fileURLToPath(import.meta.resolve("lucide"))),
		"../esm/icons",
	);
	const files = (await readdir(folder)).filter((file) => file.endsWith(".mjs"));
	return files.map((file) => {
		const name = file.slice(0, -".mjs".length);
		const words = name.split("-").map(capitalized);
		const node = nodes[words.join("")]!;
		return {
			info: { name, title: words.join(" ") },
			keys: [name, ...(otherNames.get(node) ?? [])].map(keyOf),
			variants: ["default"],
			svg: () => lucideSvg(node),
		};
	});
}

async function brandEntries(): Promise<Entry[]> {
	const brands = await import("thesvg");
	return Object.values(brands).map(
		({ slug, title, hex, categories, variants }) => {
			const names = Object.keys(variants);
			return {
				info: { name: slug, title, hex, categories, variants: names },
				keys: [keyOf(slug), keyOf(title)],
				variants: names,
				svg: (variant) => sized(variants[variant]!),
			};
		},
	);
}

function indexOf(source: Source): Promise<Map<string, Entry>> {
	const found = indexes.get(source);
	if (found) return found;
	const pending = (source === "lucide" ? lucideEntries() : brandEntries()).then(
		(entries) =>
			new Map(
				entries
					.sort((a, b) => (a.info.name < b.info.name ? -1 : 1))
					.map((entry) => [entry.info.name, entry]),
			),
	);
	indexes.set(source, pending);
	return pending.catch((error: unknown) => {
		indexes.delete(source);
		throw error;
	});
}

export async function searchIcons({
	source,
	query = "",
	limit = 30,
	previews,
}: Schemas["IconSearch"]): Promise<Schemas["IconResults"]> {
	const wanted = keyOf(query);
	const matches = [...(await indexOf(source)).values()].filter(({ keys }) =>
		keys.some((key) => key.includes(wanted)),
	);
	const exact = new Set(matches.filter(({ keys }) => keys.includes(wanted)));
	return {
		icons: [...exact, ...matches.filter((entry) => !exact.has(entry))]
			.slice(0, limit)
			.map(({ info, variants, svg }) =>
				previews
					? {
							...info,
							previews: Object.fromEntries(
								variants.map((variant) => [variant, svg(variant)]),
							),
						}
					: info,
			),
	};
}

const kindOf = (source: Source) =>
	source === "lucide" ? "Lucide icon" : "brand logo";

async function entryOf(source: Source, name: string): Promise<Entry> {
	const entry = (await indexOf(source)).get(name);
	if (!entry)
		throw new HttpError(404, `There is no ${kindOf(source)} named ${name}`);
	return entry;
}

export const iconVariants = async (
	source: Source,
	name: string,
): Promise<string[]> => (await entryOf(source, name)).variants;

export async function iconSvg({
	source,
	name,
	variant = "default",
}: Schemas["IconRequest"]): Promise<string> {
	const entry = await entryOf(source, name);
	const kind = kindOf(source);
	if (!entry.variants.includes(variant))
		throw new HttpError(
			404,
			`The ${name} ${kind} has no ${variant} variant. It has: ${entry.variants.join(", ")}`,
		);
	return entry.svg(variant);
}
