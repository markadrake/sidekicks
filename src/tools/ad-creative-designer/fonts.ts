import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { components } from "./generated/api.d.ts";

type Schemas = components["schemas"];
type FontFile = Schemas["FontFiles"]["files"][number];
type Member = { weight: number; traits: number; path: string };
type Catalog = { names: string[]; byFamily: Map<string, Member[]> };

const run = promisify(execFile);
const systemDir = "/System/Library/Fonts";
const appKitWeights = [2, 3, 4, 5, 6, 8, 9, 10, 12];
const italicTrait = 1;
const stretched = 32 | 64;
const systemFaces: { name: string; file: string; italic?: boolean }[] = [
	{ name: "SF Pro", file: "SFNS.ttf" },
	{ name: "SF Pro", file: "SFNSItalic.ttf", italic: true },
	{ name: "SF Mono", file: "SFNSMono.ttf" },
	{ name: "SF Mono", file: "SFNSMonoItalic.ttf", italic: true },
	{ name: "SF Pro Rounded", file: "SFNSRounded.ttf" },
	{ name: "SF Compact", file: "SFCompact.ttf" },
	{ name: "SF Compact", file: "SFCompactItalic.ttf", italic: true },
	{ name: "SF Compact Rounded", file: "SFCompactRounded.ttf" },
	{ name: "New York", file: "NewYork.ttf" },
	{ name: "New York", file: "NewYorkItalic.ttf", italic: true },
];

const bytes = new Map<string, Promise<Buffer>>();
const served = new Map<string, Promise<Schemas["FontFiles"]>>();
let catalog: Promise<Catalog> | undefined;

async function askMac<Result>(script: string): Promise<Result | undefined> {
	if (process.platform !== "darwin") return;
	const { stdout } = await run(
		"/usr/bin/osascript",
		[
			"-l",
			"JavaScript",
			"-e",
			`ObjC.import("AppKit"); const manager = $.NSFontManager.sharedFontManager; function run() { return JSON.stringify(${script}); }`,
		],
		{ maxBuffer: 16 * 1024 * 1024 },
	);
	return JSON.parse(stdout);
}

function readCatalog(): Promise<Catalog> {
	catalog ??= askMac<{
		names: string[];
		members: [string, number, number, string][];
	}>(`(() => {
		const families = ObjC.deepUnwrap(manager.availableFontFamilies) || [];
		const names = [];
		const members = [];
		for (const family of families) {
			if (String(family).startsWith(".")) continue;
			names.push(family);
			const found = ObjC.deepUnwrap(manager.availableMembersOfFontFamily(family)) || [];
			for (const member of found) {
				const font = $.NSFont.fontWithNameSize(member[0], 12);
				let path = "";
				if (font) {
					const url = font.fontDescriptor.objectForKey("NSCTFontFileURLAttribute");
					if (url) path = String(ObjC.unwrap(url.path) || "");
				}
				members.push([family, member[2], member[3], path]);
			}
		}
		return { names, members };
	})()`)
		.then((result) => {
			const byFamily = new Map<string, Member[]>();
			for (const [family, weight, traits, path] of result?.members ?? []) {
				const found = byFamily.get(family) ?? [];
				found.push({ weight, traits, path });
				byFamily.set(family, found);
			}
			return { names: result?.names ?? [], byFamily };
		})
		.catch((error: unknown) => {
			catalog = undefined;
			throw error;
		});
	return catalog;
}

function readBytes(path: string): Promise<Buffer> {
	const found = bytes.get(path);
	if (found) return found;
	const pending = readFile(path);
	bytes.set(path, pending);
	return pending.catch((error: unknown) => {
		bytes.delete(path);
		throw error;
	});
}

function toWeight(appKitWeight: number): number {
	const index = appKitWeights.findIndex((weight) => weight >= appKitWeight);
	return index < 0 ? 900 : (index + 1) * 100;
}

function clampWeight(value: number): number {
	return Math.min(1000, Math.max(1, value));
}

function tableOf(font: Buffer, tag: string): Buffer | undefined {
	const tables = font.readUInt16BE(4);
	for (let index = 0; index < tables; index++) {
		const at = 12 + index * 16;
		if (font.toString("latin1", at, at + 4) !== tag) continue;
		const offset = font.readUInt32BE(at + 8);
		return font.subarray(offset, offset + font.readUInt32BE(at + 12));
	}
}

export function weightsIn(
	font: Buffer,
): { minWeight: number; maxWeight: number } | undefined {
	const fvar = tableOf(font, "fvar");
	if (fvar) {
		const axes = fvar.readUInt16BE(8);
		const axisSize = fvar.readUInt16BE(10);
		for (let axis = 0; axis < axes; axis++) {
			const start = 16 + axis * axisSize;
			if (fvar.toString("latin1", start, start + 4) !== "wght") continue;
			return {
				minWeight: clampWeight(Math.round(fvar.readInt32BE(start + 4) / 65536)),
				maxWeight: clampWeight(
					Math.round(fvar.readInt32BE(start + 12) / 65536),
				),
			};
		}
	}
	const os2 = tableOf(font, "OS/2");
	if (!os2 || os2.length < 6) return;
	const weight = clampWeight(os2.readUInt16BE(4));
	return { minWeight: weight, maxWeight: weight };
}

function weightRange(font: Buffer): { minWeight: number; maxWeight: number } {
	return weightsIn(font) ?? { minWeight: 400, maxWeight: 400 };
}

async function filesFrom(members: Member[]): Promise<FontFile[]> {
	const added = members.filter(
		({ path }) =>
			path && !path.startsWith("/System/") && /\.(ttf|otf)$/i.test(path),
	);
	const usable = added.filter(({ traits }) => !(traits & stretched));
	const weights = new Map<string, { weights: number[]; italic: boolean }>();
	for (const { path, weight, traits } of usable.length ? usable : added) {
		const found = weights.get(path);
		const italic = Boolean(traits & italicTrait);
		weights.set(path, {
			weights: [...(found?.weights ?? []), toWeight(weight)],
			italic: found ? found.italic && italic : italic,
		});
	}
	return Promise.all(
		[...weights].map(async ([path, found]) => {
			const font = await readBytes(path);
			return {
				...(weightsIn(font) ?? {
					minWeight: Math.min(...found.weights),
					maxWeight: Math.max(...found.weights),
				}),
				...(found.italic ? { style: "italic" as const } : {}),
				data: font.toString("base64"),
			};
		}),
	);
}

async function systemFont(
	name: string,
): Promise<Schemas["FontFiles"] | undefined> {
	const faces = systemFaces.filter((face) => face.name === name);
	if (!faces.length) return;
	const files: FontFile[] = [];
	for (const face of faces) {
		const path = join(systemDir, face.file);
		try {
			await access(path);
		} catch {
			continue;
		}
		const font = await readBytes(path);
		files.push({
			...weightRange(font),
			...(face.italic ? { style: "italic" as const } : {}),
			data: font.toString("base64"),
		});
	}
	return { files };
}

async function loadFont(name: string): Promise<Schemas["FontFiles"]> {
	const system = await systemFont(name);
	if (system?.files.length) return system;
	const { byFamily } = await readCatalog();
	return { files: await filesFrom(byFamily.get(name) ?? []) };
}

async function systemNames(): Promise<string[]> {
	const names = new Set<string>();
	for (const face of systemFaces) {
		const present = await access(join(systemDir, face.file)).then(
			() => true,
			() => false,
		);
		if (present) names.add(face.name);
	}
	return [...names];
}

export async function listFonts(): Promise<Schemas["FontNames"]> {
	catalog = undefined;
	served.clear();
	const [{ names }, extra] = await Promise.all([readCatalog(), systemNames()]);
	return {
		names: [...new Set([...names, ...extra])].sort((a, b) =>
			a.localeCompare(b),
		),
	};
}

export function getFont({
	name,
}: Schemas["FontName"]): Promise<Schemas["FontFiles"]> {
	const found = served.get(name);
	if (found) return found;
	const pending = loadFont(name);
	served.set(name, pending);
	return pending.catch((error: unknown) => {
		served.delete(name);
		throw error;
	});
}
