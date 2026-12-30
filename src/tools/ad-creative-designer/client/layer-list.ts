import type { AnyLayer, Layer } from "./api.js";
import { button, find, shadow } from "./element.js";

function nameOf(layer: AnyLayer): string {
	switch (layer.kind) {
		case "text":
			return layer.text.trim() || "Empty text";
		case "image":
			return "Image";
		case "shape":
			return layer.shape === "ellipse" ? "Ellipse" : "Rectangle";
		case "pattern":
			return "Pattern";
		case "group":
			return layer.direction === "row" ? "Row" : "Column";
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
					this.#item(layer, index, layers.length, selection, false),
				)
				.reverse(),
		);
	}

	#item(
		layer: AnyLayer,
		index: number,
		count: number,
		selection: Set<string>,
		isChild: boolean,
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
			isChild
				? arrow("↑", `Move ${name} earlier`, -1)
				: arrow("↑", `Bring ${name} forward`, 1),
			isChild
				? arrow("↓", `Move ${name} later`, 1)
				: arrow("↓", `Send ${name} backward`, -1),
			button("✕", `Remove ${name}`, () => send("remove", { id })),
		);

		if (layer.kind === "group") {
			const list = document.createElement("ol");
			list.append(
				...layer.children.map((child, position) =>
					this.#item(child, position, layer.children.length, selection, true),
				),
			);
			item.append(list);
		}
		return item;
	}
}

customElements.define("layer-list", LayerList);
