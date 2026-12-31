import { api, type DesignImage } from "./api.js";
import { fontsOf, rememberFont, toFontCss } from "./font-css.js";

const ready = new Set<string>();
const pending = new Map<string, Promise<boolean>>();

async function register(name: string): Promise<boolean> {
	const files = await api.getFont(name);
	const css = toFontCss(name, files);
	if (!css) return false;
	rememberFont(name, css);
	await Promise.all(
		files.files.map(async (file) => {
			const face = new FontFace(
				name,
				`url(data:font/sfnt;base64,${file.data})`,
				{
					style: file.style ?? "normal",
					weight: `${file.minWeight} ${file.maxWeight}`,
				},
			);
			await face.load();
			document.fonts.add(face);
		}),
	);
	return true;
}

function loadOne(name: string): Promise<boolean> {
	const key = name.toLowerCase();
	const found = pending.get(key);
	if (found) return found;
	const task = register(name).then(
		(loaded) => {
			ready.add(key);
			return loaded;
		},
		(cause: unknown) => {
			pending.delete(key);
			throw cause;
		},
	);
	pending.set(key, task);
	return task;
}

export class InstalledFonts {
	#names = new Map<string, string>();

	async list(): Promise<string[]> {
		const { names } = await api.listFonts();
		this.#names = new Map(names.map((name) => [name.toLowerCase(), name]));
		return names;
	}

	ensure(name: string): Promise<boolean> {
		return loadOne(this.#names.get(name.toLowerCase()) ?? name);
	}

	async load(images: DesignImage[]): Promise<boolean> {
		const names = [
			...new Set(
				fontsOf(images).flatMap(
					(name) => this.#names.get(name.toLowerCase()) ?? [],
				),
			),
		];
		const missing = names.filter((name) => !ready.has(name.toLowerCase()));
		if (!missing.length) return false;
		const added = await Promise.all(missing.map((name) => loadOne(name)));
		return added.some(Boolean);
	}
}
