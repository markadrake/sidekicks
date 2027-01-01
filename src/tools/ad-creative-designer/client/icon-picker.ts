import { api, type Icon, type IconRequest, type IconSource } from "./api.js";
import { find, shadow } from "./element.js";
import { iconUrl } from "./icon-source.js";

const pageSize = 60;

export class IconPicker extends HTMLElement {
	#root = shadow(
		this,
		"icon-picker.css",
		`<dialog aria-label="Icons">
			<header>
				<h2>Icons</h2>
				<input type="search" aria-label="Find an icon">
				<div role="group" aria-label="Source">
					<button type="button" name="lucide">Lucide</button>
					<button type="button" name="brand">Brands</button>
				</div>
				<button type="button" name="close">Close</button>
			</header>
			<p role="status"></p>
			<ul></ul>
		</dialog>`,
	);
	#dialog = find<HTMLDialogElement>(this.#root, "dialog");
	#list = find<HTMLUListElement>(this.#root, "ul");
	#status = find(this.#root, "p");
	#find = find<HTMLInputElement>(this.#root, 'input[type="search"]');
	#sources = {
		lucide: find<HTMLButtonElement>(this.#root, '[name="lucide"]'),
		brand: find<HTMLButtonElement>(this.#root, '[name="brand"]'),
	};
	#source: IconSource = "lucide";
	#asked = 0;

	constructor() {
		super();
		this.#find.addEventListener("input", () => void this.#search());
		for (const [source, button] of Object.entries(this.#sources))
			button.addEventListener("click", () => {
				this.#source = source as IconSource;
				void this.#search();
			});
		find(this.#root, '[name="close"]').addEventListener("click", () =>
			this.#dialog.close(),
		);
		this.#dialog.addEventListener("click", (event) => {
			if (event.target === this.#dialog) this.#dialog.close();
		});
		this.addEventListener("keydown", (event) => event.stopPropagation());
	}

	open(): void {
		if (!this.#dialog.open) this.#dialog.showModal();
		this.#find.focus();
		void this.#search();
	}

	async #search(): Promise<void> {
		const source = this.#source;
		const asked = ++this.#asked;
		for (const [name, button] of Object.entries(this.#sources))
			button.ariaPressed = String(name === source);
		try {
			const { icons } = await api.searchIcons({
				source,
				query: this.#find.value,
				limit: pageSize,
				previews: true,
			});
			if (asked !== this.#asked) return;
			this.#list.replaceChildren(
				...icons.map((entry) => this.#item(source, entry)),
			);
			this.#list.scrollTop = 0;
			this.#status.textContent = !icons.length
				? "Nothing matches"
				: icons.length === pageSize
					? `Showing the first ${pageSize}. Type to narrow the list.`
					: "";
		} catch (cause) {
			if (asked !== this.#asked) return;
			this.#list.replaceChildren();
			this.#status.textContent =
				cause instanceof Error ? cause.message : String(cause);
		}
	}

	#item(source: IconSource, { name, title, previews = {} }: Icon): HTMLElement {
		const item = document.createElement("li");
		const button = document.createElement("button");
		button.type = "button";
		button.title = title;
		const picture = document.createElement("img");
		picture.alt = "";
		picture.loading = "lazy";
		const label = document.createElement("span");
		label.textContent = title;
		button.append(picture, label);
		item.append(button);
		let variant = "default";
		const paint = () => {
			picture.src = iconUrl(previews[variant] ?? "");
		};
		paint();
		const variants = Object.keys(previews);
		if (variants.length > 1) {
			const choice = document.createElement("select");
			choice.ariaLabel = `Variant of ${title}`;
			choice.append(...variants.map((value) => new Option(value)));
			choice.value = variant;
			choice.addEventListener("change", () => {
				variant = choice.value;
				paint();
			});
			item.append(choice);
		}
		button.addEventListener("click", () => {
			const detail: IconRequest =
				variant === "default" ? { source, name } : { source, name, variant };
			this.#dialog.close();
			this.dispatchEvent(new CustomEvent("pick", { detail }));
		});
		return item;
	}
}

customElements.define("icon-picker", IconPicker);
