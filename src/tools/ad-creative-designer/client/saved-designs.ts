import type { DesignSummary } from "./api.js";
import { button, find, shadow } from "./element.js";
import { platforms } from "./platforms.js";

export class SavedDesigns extends HTMLElement {
	#root = shadow(
		this,
		"saved-designs.css",
		"<h2>Saved designs</h2><p>Nothing saved yet.</p><ul></ul>",
	);

	show(designs: DesignSummary[]): void {
		find(this.#root, "p").hidden = designs.length > 0;
		find(this.#root, "ul").replaceChildren(
			...designs.map(({ id, title, description, platform, ratio }) => {
				const send = (name: string) => () =>
					this.dispatchEvent(new CustomEvent(name, { detail: { id, title } }));
				const open = button(title, `Open ${title}`, send("open"));
				for (const text of [
					description,
					`${platforms[platform].label} ${ratio}`,
				])
					if (text)
						open.appendChild(document.createElement("small")).textContent =
							text;
				const item = document.createElement("li");
				item.append(
					open,
					button("Duplicate", `Open a copy of ${title}`, send("duplicate")),
					button("✕", `Delete ${title}`, send("delete")),
				);
				return item;
			}),
		);
	}
}

customElements.define("saved-designs", SavedDesigns);
