import type { Layer } from "./api.js";
import { button, find, shadow } from "./element.js";

function nameOf(layer: Layer): string {
	switch (layer.kind) {
		case "text":
			return layer.text.trim() || "Empty text";
		case "image":
			return "Image";
		case "gradient":
			return layer.gradient.kind === "linear"
				? "Linear gradient"
				: "Radial gradient";
	}
}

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
				.map((layer, index) =>
					this.#item(layer, index, layers.length, selection),
				)
				.reverse(),
		);
	}

	#item(
		layer: Layer,
		index: number,
		count: number,
		selection: Set<string>,
	): HTMLLIElement {
		const { id } = layer;
		const name = nameOf(layer);
		const send = (type: string, detail: object) =>
			this.dispatchEvent(new CustomEvent(type, { detail }));

		const select = button("", `Select ${name}`, (event) =>
			send("select", { id, add: event.shiftKey }),
		);
		select.ariaPressed = String(selection.has(id));
		const text = document.createElement("span");
		text.textContent = name;
		select.append(text);
		if ("placeholder" in layer && layer.placeholder) {
			const placeholder = document.createElement("small");
			placeholder.textContent = layer.placeholder;
			select.append(placeholder);
		}

		const arrow = (symbol: string, label: string, by: 1 | -1) => {
			const element = button(symbol, label, () => send("move", { id, by }));
			element.disabled = index + by < 0 || index + by >= count;
			return element;
		};
		const item = document.createElement("li");
		item.append(
			select,
			arrow("↑", `Bring ${name} forward`, 1),
			arrow("↓", `Send ${name} backward`, -1),
			button("✕", `Remove ${name}`, () => send("remove", { id })),
		);
		return item;
	}
}

customElements.define("layer-list", LayerList);
