import { find, shadow } from "./element.js";

const storageKey = "ad-creative-designer-font-display";
type Layout = "grid" | "row";

function storedLayout(): Layout {
	try {
		return localStorage.getItem(storageKey) === "row" ? "row" : "grid";
	} catch {
		return "grid";
	}
}

export class FontBrowser extends HTMLElement {
	#root = shadow(
		this,
		"font-browser.css",
		`<dialog aria-label="Fonts">
			<header>
				<h2>Fonts</h2>
				<input type="search" aria-label="Find a font">
				<div role="group" aria-label="Layout">
					<button type="button" name="grid">Grid</button>
					<button type="button" name="row">Row</button>
				</div>
				<button type="button" name="close">Close</button>
			</header>
			<ul></ul>
		</dialog>`,
	);
	#dialog = find<HTMLDialogElement>(this.#root, "dialog");
	#list = find<HTMLUListElement>(this.#root, "ul");
	#find = find<HTMLInputElement>(this.#root, "input");
	#layouts = {
		grid: find<HTMLButtonElement>(this.#root, '[name="grid"]'),
		row: find<HTMLButtonElement>(this.#root, '[name="row"]'),
	};
	#seen = new Set<string>();
	#queued = new Set<string>();
	#queue: string[] = [];
	#active = 0;
	#names: string[] = [];
	#text = "";
	#font = "";
	#weight = 400;
	#layout: Layout = storedLayout();
	#watch: IntersectionObserver;
	load: (name: string) => Promise<boolean> = async () => false;

	constructor() {
		super();
		this.#find.addEventListener("input", () => this.#filter());
		this.#layouts.grid.addEventListener("click", () => this.#use("grid"));
		this.#layouts.row.addEventListener("click", () => this.#use("row"));
		find(this.#root, '[name="close"]').addEventListener("click", () =>
			this.#dialog.close(),
		);
		this.#dialog.addEventListener("click", (event) => {
			if (event.target === this.#dialog) this.#dialog.close();
		});
		this.#use(this.#layout);
		this.#watch = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const name = (entry.target as HTMLElement).dataset.font;
					if (!name) continue;
					this.#watch.unobserve(entry.target);
					this.#ask(name);
				}
			},
			{ root: this.#list },
		);
	}

	setNames(names: string[]): void {
		if (
			names.length === this.#names.length &&
			names.every((name, index) => name === this.#names[index])
		)
			return;
		this.#names = names;
		this.#render();
	}

	open(text: string, font: string, weight: number): void {
		this.#text = text;
		this.#font = font;
		this.#weight = weight;
		this.#paint();
		if (!this.#dialog.open) this.#dialog.showModal();
		this.#list
			.querySelector("[aria-pressed='true']")
			?.scrollIntoView({ block: "nearest" });
		this.#find.focus();
	}

	close(): void {
		this.#dialog.close();
	}

	follow(text: string, font: string, weight: number): void {
		this.#text = text;
		this.#font = font;
		this.#weight = weight;
		if (this.#dialog.open) this.#paint();
	}

	#use(layout: Layout): void {
		this.#layout = layout;
		this.#list.dataset.layout = layout;
		for (const [name, button] of Object.entries(this.#layouts))
			button.ariaPressed = String(name === layout);
		try {
			localStorage.setItem(storageKey, layout);
		} catch {
			return;
		}
	}

	#sample(name: string): string {
		const text = this.#text.trim();
		return text || name;
	}

	#render(): void {
		this.#watch.disconnect();
		const items = this.#names.map((name) => {
			const item = document.createElement("li");
			item.dataset.font = name;
			const button = document.createElement("button");
			button.type = "button";
			const label = document.createElement("span");
			label.textContent = name;
			const sample = document.createElement("strong");
			sample.style.fontFamily = JSON.stringify(name);
			button.append(label, sample);
			button.addEventListener("click", () => {
				this.dispatchEvent(
					new CustomEvent("pick", { detail: name, bubbles: true }),
				);
				this.#dialog.close();
			});
			item.append(button);
			return item;
		});
		this.#list.replaceChildren(...items);
		this.#filter();
		this.#paint();
		for (const item of items) this.#watch.observe(item);
	}

	#paint(): void {
		for (const item of this.#list.children) {
			const button = item.querySelector("button");
			const sample = item.querySelector("strong");
			const name = (item as HTMLElement).dataset.font ?? "";
			if (!button || !sample) continue;
			button.ariaPressed = String(name === this.#font);
			sample.textContent = this.#sample(name);
			sample.style.fontWeight = String(this.#weight);
		}
	}

	#filter(): void {
		const query = this.#find.value.trim().toLowerCase();
		for (const item of this.#list.children) {
			const name = (item as HTMLElement).dataset.font ?? "";
			(item as HTMLElement).hidden =
				query !== "" && !name.toLowerCase().includes(query);
		}
	}

	#ask(name: string): void {
		if (this.#seen.has(name) || this.#queued.has(name)) return;
		this.#queued.add(name);
		this.#queue.push(name);
		this.#pump();
	}

	#pump(): void {
		while (this.#active < 3 && this.#queue.length) {
			const name = this.#queue.shift();
			if (!name) return;
			this.#active += 1;
			void this.load(name)
				.catch(() => false)
				.finally(() => {
					this.#active -= 1;
					this.#seen.add(name);
					this.#pump();
				});
		}
	}
}

customElements.define("font-browser", FontBrowser);
