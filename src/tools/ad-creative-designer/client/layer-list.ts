import type { Layer } from "./api.js";
import { button, find, shadow } from "./element.js";

export class LayerList extends HTMLElement {
	#root = shadow(
		this,
		"layer-list.css",
		"<h2>Layers</h2><p>Add text or an image to start.</p><ol></ol>",
	);

	show(layers: Layer[], selection: Set<string>): void {
		find(this.#root, "p").hidden = layers.length > 0;
		find(this.#root, "ol").replaceChildren(
			...layers
				.map((layer, index) => {
					const name =
						layer.kind === "text" ? layer.text.trim() || "Empty text" : "Image";
					const send = (type: string, detail: object) =>
						this.dispatchEvent(new CustomEvent(type, { detail }));
					const select = button(name, `Select ${name}`, (event) =>
						send("select", { id: layer.id, add: event.shiftKey }),
					);
					select.ariaPressed = String(selection.has(layer.id));
					const forward = button("↑", `Bring ${name} forward`, () =>
						send("move", { from: index, to: index + 1 }),
					);
					forward.disabled = index === layers.length - 1;
					const backward = button("↓", `Send ${name} backward`, () =>
						send("move", { from: index, to: index - 1 }),
					);
					backward.disabled = index === 0;
					const item = document.createElement("li");
					item.append(
						select,
						forward,
						backward,
						button("✕", `Remove ${name}`, () =>
							send("remove", { id: layer.id }),
						),
					);
					return item;
				})
				.reverse(),
		);
	}
}

customElements.define("layer-list", LayerList);
