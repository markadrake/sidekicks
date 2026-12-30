import type { PaletteColor } from "./api.js";
import { button, find, shadow } from "./element.js";

export class ColorPalette extends HTMLElement {
	#root = shadow(
		this,
		"color-palette.css",
		`<h2>Colors</h2><p>No saved colors yet.</p><ul></ul>
		<form>
			<input type="color" name="color" value="#0b6e4f" aria-label="New color">
			<input name="name" placeholder="Name" aria-label="Color name" autocomplete="off" required>
			<button>Add</button>
		</form>`,
	);
	#colors: PaletteColor[] = [];

	constructor() {
		super();
		const form = find<HTMLFormElement>(this.#root, "form");
		const color = find<HTMLInputElement>(form, '[name="color"]');
		const name = find<HTMLInputElement>(form, '[name="name"]');
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			const added = { name: name.value.trim(), color: color.value };
			if (!added.name) return;
			name.value = "";
			this.#change([...this.#colors, added]);
		});
	}

	show(colors: PaletteColor[]): void {
		this.#colors = colors;
		find(this.#root, "p").hidden = colors.length > 0;
		find(this.#root, "ul").replaceChildren(
			...colors.map((entry, index) => {
				const swatch = button("", `Use ${entry.name} ${entry.color}`, () =>
					this.dispatchEvent(new CustomEvent("pick", { detail: entry.color })),
				);
				for (const type of ["pointerdown", "mousedown"])
					swatch.addEventListener(type, (event) => event.preventDefault());
				const chip = document.createElement("span");
				chip.style.background = entry.color;
				const name = document.createElement("span");
				name.textContent = entry.name;
				swatch.append(chip, name);
				const item = document.createElement("li");
				item.append(
					swatch,
					button("✕", `Remove ${entry.name}`, () =>
						this.#change(this.#colors.filter((_, at) => at !== index)),
					),
				);
				return item;
			}),
		);
	}

	#change(colors: PaletteColor[]): void {
		this.show(colors);
		this.dispatchEvent(new CustomEvent("change", { detail: colors }));
	}
}

customElements.define("color-palette", ColorPalette);

export function offerColors(
	root: ShadowRoot | Document,
	colors: PaletteColor[],
): void {
	let list = root.querySelector("datalist#palette");
	if (!list) {
		list = document.createElement("datalist");
		list.id = "palette";
		(root instanceof Document ? root.body : root).append(list);
	}
	list.replaceChildren(
		...colors.map(({ name, color }) => new Option(name, color)),
	);
	for (const input of root.querySelectorAll("input[type=color]"))
		input.setAttribute("list", "palette");
}
