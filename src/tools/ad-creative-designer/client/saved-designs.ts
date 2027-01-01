import type { DesignSummary } from "./api.js";
import { button, dropdown, find, icon, shadow } from "./element.js";
import { platforms } from "./platforms.js";

const moreIcon = "M12 5h.01M12 12h.01M12 19h.01";
const noBrand = "none";
const storageKey = "ad-creative-designer-open-brand";

const savedTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

const line = (kind: "strong" | "small", text: string) => {
	const element = document.createElement(kind);
	element.textContent = text;
	return element;
};

export class SavedDesigns extends HTMLElement {
	#root = shadow(
		this,
		"saved-designs.css",
		`<dialog aria-label="Open a design">
			<header>
				<h2>Open a design</h2>
				<button type="button" name="close">Close</button>
			</header>
			<search>
				<input type="search" aria-label="Find a design" placeholder="Title, description, brand or folder" autocomplete="off">
				<select aria-label="Brand"></select>
			</search>
			<p role="status"></p>
			<p data-empty hidden></p>
			<div></div>
		</dialog>`,
	);
	#dialog = find<HTMLDialogElement>(this.#root, "dialog");
	#find = find<HTMLInputElement>(this.#root, 'input[type="search"]');
	#brand = find<HTMLSelectElement>(this.#root, "select");
	#list = find(this.#root, "dialog > div");
	#designs: DesignSummary[] | undefined;
	#opens = new Map<string, HTMLButtonElement>();
	#openId: string | undefined;
	#openingId: string | undefined;

	constructor() {
		super();
		this.#find.addEventListener("input", () => this.#render());
		this.#brand.addEventListener("change", () => {
			localStorage.setItem(storageKey, this.#brand.value);
			this.#render();
		});
		find(this.#root, '[name="close"]').addEventListener("click", () =>
			this.close(),
		);
		this.#dialog.addEventListener("click", (event) => {
			if (event.target === this.#dialog) this.close();
		});
		this.#dialog.addEventListener("keydown", (event) => this.#press(event));
		this.addEventListener("keydown", (event) => event.stopPropagation());
		for (const type of ["copy", "paste"])
			this.addEventListener(type, (event) => event.stopPropagation());
	}

	open(): void {
		if (this.#dialog.open) return;
		this.fail("");
		this.#find.value = "";
		this.#brand.value = localStorage.getItem(storageKey) ?? "";
		if (this.#brand.selectedIndex < 0) this.#brand.value = "";
		this.#render();
		this.#dialog.showModal();
		this.#find.focus();
		this.#list.scrollTop = 0;
	}

	close(): void {
		this.#dialog.close();
	}

	fail(message: string): void {
		find(this.#root, '[role="status"]').textContent = message;
	}

	mark(openId: string | undefined, openingId?: string): void {
		this.#openId = openId;
		this.#openingId = openingId;
		for (const [id, open] of this.#opens) {
			open.ariaCurrent = id === openId && !openingId ? "true" : null;
			open.ariaBusy = id === openingId ? "true" : null;
		}
	}

	show(designs: DesignSummary[]): void {
		this.#designs = designs;
		const brands = new Map(
			designs.flatMap(({ brand, brandName }) =>
				brand && brandName !== undefined ? [[brand, brandName] as const] : [],
			),
		);
		const options = [
			new Option("All", ""),
			...[...brands]
				.sort(([, a], [, b]) => a.localeCompare(b))
				.map(([id, name]) => new Option(name, id)),
		];
		if (designs.some(({ brandName }) => brandName === undefined))
			options.push(new Option("No brand", noBrand));
		const chosen = this.#brand.value;
		this.#brand.replaceChildren(...options);
		this.#brand.value = options.some(({ value }) => value === chosen)
			? chosen
			: "";
		this.#render();
	}

	#press(event: KeyboardEvent): void {
		const target = event.target as HTMLElement;
		const rows = [...this.#opens.values()];
		if (event.key === "Enter" && target === this.#find) {
			event.preventDefault();
			rows[0]?.click();
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		const from =
			target === this.#find
				? 0
				: rows.findIndex((row) => row.parentElement?.contains(target));
		if (from < 0 || target.closest("[popover]")) return;
		event.preventDefault();
		const to = from + (event.key === "ArrowDown" ? 1 : -1);
		if (to < 0) this.#find.focus();
		else rows[Math.min(to, rows.length - 1)]?.focus();
	}

	#matches(): DesignSummary[] {
		const query = this.#find.value.trim().toLocaleLowerCase();
		const brand = this.#brand.value;
		return (this.#designs ?? [])
			.filter(
				(design) =>
					(!brand ||
						(design.brandName === undefined ? noBrand : design.brand) ===
							brand) &&
					[design.title, design.description, design.brandName, design.folder]
						.join("\n")
						.toLocaleLowerCase()
						.includes(query),
			)
			.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
	}

	#render(): void {
		const focused = this.#root.activeElement;
		const focusedId = [...this.#opens].find(([, open]) =>
			open.parentElement?.contains(focused),
		)?.[0];
		const hadFocus = this.#list.contains(focused);
		const matches = this.#matches();
		const empty = find(this.#root, "[data-empty]");
		empty.hidden = !this.#designs || matches.length > 0;
		empty.textContent = this.#designs?.length
			? "No designs match."
			: "Nothing saved yet.";
		const folders = new Map<string, DesignSummary[]>();
		for (const design of matches) {
			const folder = design.folder ?? "";
			folders.set(folder, [...(folders.get(folder) ?? []), design]);
		}
		this.#opens.clear();
		this.#list.replaceChildren(
			...[...folders]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([folder, designs]) => {
					const section = document.createElement("section");
					if (folder)
						section.appendChild(document.createElement("h3")).textContent =
							folder;
					section
						.appendChild(document.createElement("ul"))
						.append(...designs.map((design) => this.#item(design)));
					return section;
				}),
		);
		this.mark(this.#openId, this.#openingId);
		if (hadFocus) (this.#opens.get(focusedId ?? "") ?? this.#find).focus();
	}

	#item(design: DesignSummary): HTMLLIElement {
		const { id, title, description, brandName } = design;
		const send = (name: string) => () => {
			this.#opens.get(id)?.focus();
			this.fail("");
			this.dispatchEvent(new CustomEvent(name, { detail: { id, title } }));
		};
		const open = button("", `Open ${title}`, send("open"));
		open.title = description;
		this.#opens.set(id, open);
		const time = document.createElement("time");
		time.dateTime = design.savedAt;
		time.textContent = savedTime.format(new Date(design.savedAt));
		const count = design.creatives.length;
		const facts = line(
			"small",
			[
				brandName,
				[
					...new Set(
						design.creatives.map(
							({ platform, ratio }) => `${platforms[platform].label} ${ratio}`,
						),
					),
				].join(", "),
				`${count} creative${count === 1 ? "" : "s"}`,
				"",
			]
				.filter((fact) => fact !== undefined)
				.join(" · "),
		);
		facts.append(time);
		open.append(line("strong", title), facts);
		if (description) open.append(line("small", description));
		const more = button("", `More for ${title}`, () => {});
		more.append(icon(moreIcon));
		const menu = dropdown(more, [
			button("Duplicate", `Open a copy of ${title}`, send("duplicate")),
			button("Delete", `Delete ${title}`, send("delete")),
		]);
		menu.addEventListener("toggle", () => {
			const { bottom, height } = menu.getBoundingClientRect();
			if (bottom > innerHeight)
				menu.style.top = `${more.getBoundingClientRect().top - height - 4}px`;
		});
		const item = document.createElement("li");
		item.append(open, more, menu);
		return item;
	}
}

customElements.define("saved-designs", SavedDesigns);
