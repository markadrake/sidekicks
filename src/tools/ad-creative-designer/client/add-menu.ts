import { button, find, icon, shadow } from "./element.js";

const choices = [
	{ name: "text", label: "Text", path: "M5 7V4h14v3M12 4v16M9 20h6" },
	{
		name: "box",
		label: "Box",
		path: "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z",
	},
	{
		name: "line",
		label: "Line",
		path: "M4 15c2.5-6 5-6 8 0s5.5 6 8 0",
	},
	{
		name: "image",
		label: "Image",
		path: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
	},
	{
		name: "logo",
		label: "Brand logo",
		path: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
	},
	{
		name: "icon",
		label: "Icon",
		path: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z",
	},
	{
		name: "rive",
		label: "Rive",
		path: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
	},
	{
		name: "linear",
		label: "Linear gradient",
		path: "M3 3h18v18H3zM10 3v18M14.5 3v18M18 3v18",
	},
	{
		name: "radial",
		label: "Radial gradient",
		path: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM13.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z",
	},
] as const;

export type Addable = (typeof choices)[number]["name"];

const edge = 8;

export class AddMenu extends HTMLElement {
	#root = shadow(
		this,
		"add-menu.css",
		`<form>
			<input placeholder="Add…" aria-label="Filter what to add" autocomplete="off">
			<ul></ul>
			<p role="status" hidden>Nothing matches</p>
		</form>`,
	);
	#filter = find<HTMLInputElement>(this.#root, "input");
	#items = choices.map(({ name, label, path }) => {
		const item = document.createElement("li");
		const choose = button("", `Add ${label.toLowerCase()}`, () =>
			this.#choose(name),
		);
		choose.append(icon(path), label);
		item.append(choose);
		return { name, label: label.toLowerCase(), item };
	});

	hasLogo = false;

	constructor() {
		super();
		find(this.#root, "ul").append(...this.#items.map(({ item }) => item));
		this.#filter.addEventListener("input", () => this.#show());
		find(this.#root, "form").addEventListener("submit", (event) => {
			event.preventDefault();
			const first = this.#items.find(({ item }) => !item.hidden);
			if (first) this.#choose(first.name);
		});
	}

	open(x: number, y: number): void {
		this.#filter.value = "";
		this.#show();
		this.showPopover();
		const { width, height } = this.getBoundingClientRect();
		this.style.left = `${Math.max(edge, Math.min(x, innerWidth - width - edge))}px`;
		this.style.top = `${Math.max(edge, Math.min(y, innerHeight - height - edge))}px`;
		this.#filter.focus();
	}

	#show(): void {
		const typed = this.#filter.value.trim().toLowerCase();
		for (const { name, label, item } of this.#items)
			item.hidden =
				!label.includes(typed) || (name === "logo" && !this.hasLogo);
		find(this.#root, "p").hidden = this.#items.some(({ item }) => !item.hidden);
	}

	#choose(name: Addable): void {
		this.hidePopover();
		this.dispatchEvent(new CustomEvent("add", { detail: { name } }));
	}
}

customElements.define("add-menu", AddMenu);
