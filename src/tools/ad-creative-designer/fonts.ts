import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { components } from "./generated/api.d.ts";

type Schemas = components["schemas"];
type Member = { weight: number; traits: number; path: string };

const run = promisify(execFile);
const appKitWeights = [2, 3, 4, 5, 6, 8, 9, 10, 12];
const italicTrait = 1;
const stretched = 32 | 64;

async function askMac<Result>(
	script: string,
	...input: string[]
): Promise<Result | undefined> {
	if (process.platform !== "darwin") return;
	const { stdout } = await run(
		"/usr/bin/osascript",
		[
			"-l",
			"JavaScript",
			"-e",
			`ObjC.import("AppKit"); const manager = $.NSFontManager.sharedFontManager; function run(input) { return JSON.stringify(${script}); }`,
			...input,
		],
		{ maxBuffer: 16 * 1024 * 1024 },
	);
	return JSON.parse(stdout);
}

export async function listFonts(): Promise<Schemas["FontNames"]> {
	const names = await askMac<string[]>(
		"ObjC.deepUnwrap(manager.availableFontFamilies)",
	);
	return { names: names ?? [] };
}

function toWeight(appKitWeight: number): number {
	const index = appKitWeights.findIndex((weight) => weight >= appKitWeight);
	return index < 0 ? 900 : (index + 1) * 100;
}

export async function getFont({
	name,
}: Schemas["FontName"]): Promise<Schemas["FontFiles"]> {
	const members = await askMac<Member[]>(
		`(ObjC.deepUnwrap(manager.availableMembersOfFontFamily(input[0])) || []).map(([name, , weight, traits]) => ({
			weight,
			traits,
			path: ObjC.unwrap($.NSFont.fontWithNameSize(name, 12).fontDescriptor.objectForKey("NSCTFontFileURLAttribute").path),
		}))`,
		name,
	);
	const added = (members ?? []).filter(
		({ path }) => !path.startsWith("/System/") && /\.(ttf|otf)$/i.test(path),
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
	return {
		files: await Promise.all(
			[...weights].map(async ([path, found]) => ({
				minWeight: Math.min(...found.weights),
				maxWeight: Math.max(...found.weights),
				...(found.italic ? { style: "italic" as const } : {}),
				data: await readFile(path, "base64"),
			})),
		),
	};
}
