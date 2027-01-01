import { api, type Brand } from "./api.js";
import { button, find, shadow } from "./element.js";
import {
	imageTypes,
	readImageSource,
	toImageFile,
	toSource,
} from "./image-file.js";

export class BrandManager extends HTMLElement {
	#root = shadow(
		this,
		"brand-manager.css",
		`<dialog aria-label="Brands">
			<header>
				<h2>Brands</h2>
				<button type="button" name="close">Close</button>
			</header>
			<p role="status"></p>
			<p data-empty hidden>No brands yet.</p>
			<ul></ul>
			<form>
				<input name="name" placeholder="New brand name" aria-label="New brand name" autocomplete="off" required>
				<button>Add brand</button>
			</form>
			<input type="file" accept="${imageTypes}" hidden>
		</dialog>`,
	);
	#dialog = find<HTMLDialogElement>(this.#root, "dialog");
	#list = find<HTMLUListElement>(this.#root, "ul");
	#status = find(this.#root, '[role="status"]');
	#file = find<HTMLInputElement>(this.#root, 'input[type="file"]');
	#logos = new Map<string, string>();
	#brands: Brand[] = [];
	#choosing: Brand | undefined;

	constructor() {
		super();
		const form = find<HTMLFormElement>(this.#root, "form");
		const name = find<HTMLInputElement>(form, '[name="name"]');
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			void this.#attempt(async () => {
				await api.saveBrand({
					name: name.value,
					colors: [],
					typeStyles: [],
				});
				name.value = "";
			});
		});
		this.#file.addEventListener("change", () => {
			const [file] = this.#file.files ?? [];
			this.#file.value = "";
			const brand = this.#choosing;
			if (!file || !brand) return;
			void this.#attempt(async () => {
				const source = await readImageSource(file);
				const { id } = await api.uploadImage(toImageFile(source));
				this.#logos.set(id, source);
				await api.saveBrand({ ...brand, logo: id });
			});
		});
		find(this.#root, '[name="close"]').addEventListener("click", () =>
			this.#dialog.close(),
		);
		this.#dialog.addEventListener("click", (event) => {
			if (event.target === this.#dialog) this.#dialog.close();
		});
		this.addEventListener("keydown", (event) => event.stopPropagation());
		for (const type of ["copy", "paste"])
			this.addEventListener(type, (event) => event.stopPropagation());
	}

	open(): void {
		if (!this.#dialog.open) this.#dialog.showModal();
		void this.#attempt(async () => {});
	}

	async #attempt(action: () => Promise<void>): Promise<void> {
		this.#status.textContent = "";
		try {
			await action();
		} catch (cause) {
			this.#say(cause);
		}
		try {
			await this.#refresh();
		} catch (cause) {
			this.#say(cause);
		}
	}

	#say(cause: unknown): void {
		this.#status.textContent =
			cause instanceof Error ? cause.message : String(cause);
	}

	async #refresh(): Promise<void> {
		const { brands } = await api.listBrands();
		for (const { logo } of brands)
			if (logo && !this.#logos.has(logo))
				this.#logos.set(logo, toSource(await api.getImage(logo)));
		this.#brands = brands;
		this.dispatchEvent(new CustomEvent("change", { detail: brands }));
		find(this.#root, "[data-empty]").hidden = brands.length > 0;
		this.#list.replaceChildren(
			...this.#brands.map((brand) => this.#item(brand)),
		);
	}

	#item(brand: Brand): HTMLLIElement {
		const name = document.createElement("input");
		name.value = brand.name;
		name.ariaLabel = `Name of ${brand.name}`;
		name.autocomplete = "off";
		name.addEventListener("change", () =>
			this.#attempt(async () => {
				await api.saveBrand({ ...brand, name: name.value });
			}),
		);
		const picture = document.createElement("figure");
		if (brand.logo) {
			const logo = document.createElement("img");
			logo.alt = `Logo of ${brand.name}`;
			logo.src = this.#logos.get(brand.logo) ?? "";
			picture.append(logo);
		} else picture.append("No logo");
		const choose = button(
			"Choose logo",
			`Choose a logo for ${brand.name}`,
			() => {
				this.#choosing = brand;
				this.#file.click();
			},
		);
		const remove = button(
			"Remove logo",
			`Remove the logo of ${brand.name}`,
			() =>
				this.#attempt(async () => {
					const { logo, ...rest } = brand;
					await api.saveBrand(rest);
				}),
		);
		remove.disabled = !brand.logo;
		const destroy = button("Delete", `Delete ${brand.name}`, () => {
			if (
				!confirm(
					`Delete the brand "${brand.name}" with its colors and type styles? Its designs are kept. This cannot be undone.`,
				)
			)
				return;
			void this.#attempt(async () => {
				await api.deleteBrand(brand.id);
				this.dispatchEvent(new CustomEvent("delete", { detail: brand.id }));
			});
		});
		const item = document.createElement("li");
		item.append(picture, name, choose, remove, destroy);
		return item;
	}
}

customElements.define("brand-manager", BrandManager);
