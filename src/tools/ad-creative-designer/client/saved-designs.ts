import type { DesignSummary } from "./api.js";
import { button, dropdown, find, icon, shadow } from "./element.js";
import { platforms } from "./platforms.js";

const moreIcon = "M12 5h.01M12 12h.01M12 19h.01";

const savedTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

export class SavedDesigns extends HTMLElement {
	#root = shadow(
		this,
		"saved-designs.css",
		"<h2>Saved designs</h2><p>Nothing saved yet.</p><ul></ul>",
	);

	#opens = new Map<string, HTMLButtonElement>();
	#openId: string | undefined;
	#openingId: string | undefined;

	mark(openId: string | undefined, openingId?: string): void {
		this.#openId = openId;
		this.#openingId = openingId;
		for (const [id, open] of this.#opens) {
			open.toggleAttribute("aria-current", id === openId && !openingId);
			open.ariaBusy = id === openingId ? "true" : null;
		}
	}

	show(designs: DesignSummary[]): void {
		this.#opens.clear();
		find(this.#root, "p").hidden = designs.length > 0;
		find(this.#root, "ul").replaceChildren(
			...designs.map(({ id, title, description, platform, ratio, savedAt }) => {
				const send = (name: string) => () =>
					this.dispatchEvent(new CustomEvent(name, { detail: { id, title } }));
				const open = button(title, `Open ${title}`, send("open"));
				this.#opens.set(id, open);
				for (const text of [
					description,
					`${platforms[platform].label} ${ratio}`,
				])
					if (text)
						open.appendChild(document.createElement("small")).textContent =
							text;
				const time = document.createElement("time");
				time.dateTime = savedAt;
				time.textContent = savedTime.format(new Date(savedAt));
				open.appendChild(document.createElement("small")).append(time);
				const more = button("", `More for ${title}`, () => {});
				more.append(icon(moreIcon));
				const item = document.createElement("li");
				item.append(
					open,
					more,
					dropdown(more, [
						button("Duplicate", `Open a copy of ${title}`, send("duplicate")),
						button("Delete", `Delete ${title}`, send("delete")),
					]),
				);
				return item;
			}),
		);
		this.mark(this.#openId, this.#openingId);
	}
}

customElements.define("saved-designs", SavedDesigns);
