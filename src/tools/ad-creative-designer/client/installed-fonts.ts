import { api, type DesignImage } from "./api.js";
import { fontsOf, toFontCss } from "./font-css.js";

async function load(name: string): Promise<boolean> {
	const css = toFontCss(name, await api.getFont(name));
	if (!css) return false;
	const style = document.createElement("style");
	style.textContent = css;
	document.head.append(style);
	await Promise.all([...document.fonts].map((font) => font.load()));
	return true;
}

export class InstalledFonts {
	#names = new Map<string, string>();
	#requested = new Set<string>();

	async list(): Promise<string[]> {
		const { names } = await api.listFonts();
		this.#names = new Map(names.map((name) => [name.toLowerCase(), name]));
		return names;
	}

	async load(images: DesignImage[]): Promise<boolean> {
		const names = fontsOf(images).flatMap(
			(name) => this.#names.get(name.toLowerCase()) ?? [],
		);
		const missing = [...new Set(names)].filter(
			(name) => !this.#requested.has(name),
		);
		for (const name of missing) this.#requested.add(name);
		const added = await Promise.all(
			missing.map((name) =>
				load(name).catch((cause) => {
					this.#requested.delete(name);
					throw cause;
				}),
			),
		);
		return added.some(Boolean);
	}
}
