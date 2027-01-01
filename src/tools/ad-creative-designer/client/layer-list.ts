import type { Layer } from "./api.js";
import { button, find, icon, shadow } from "./element.js";

const gripIcon = "M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01";
const eyeIcon =
	"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0";
const eyeOffIcon =
	"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49M14.084 14.158a3 3 0 0 1-4.242-4.242M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143M2 2l20 20";

function nameOf(layer: Layer): string {
	switch (layer.kind) {
		case "text":
			return layer.text.trim() || "Empty text";
		case "image":
			return layer.placeholder?.trim() || "Image";
		case "rive":
			return "Rive";
		case "gradient":
			return layer.gradient.kind === "linear"
				? "Linear gradient"
				: "Radial gradient";
		case "line":
			return "Line";
		case "box":
			return "Box";
		case "icon":
			return layer.name;
		case "group":
			return "Group";
	}
}

export class LayerList extends HTMLElement {
	#root = shadow(
		this,
		"layer-list.css",
		"<h2>Layers</h2><p>Right-click a creative to add to it.</p><ol></ol>",
	);

	show(layers: Layer[], selection: Set<string>): void {
		find(this.#root, "p").hidden = layers.length > 0;
		find(this.#root, "ol").replaceChildren(
			...layers
				.map((layer) =>
					this.#item(layer, selection, (by) =>
						this.#send("move", { id: layer.id, by }),
					),
				)
				.reverse(),
		);
	}

	#send(type: string, detail: object): void {
		this.dispatchEvent(new CustomEvent(type, { detail }));
	}

	#item(
		layer: Layer,
		selection: Set<string>,
		move: (by: number) => void,
	): HTMLLIElement {
		const { id } = layer;
		const name = nameOf(layer);
		const send = (type: string, detail: object) => this.#send(type, detail);

		const select = button("", `Select ${name}`, (event) =>
			send("select", { id, add: event.shiftKey }),
		);
		select.ariaPressed = String(selection.has(id));
		const text = document.createElement("span");
		text.textContent = name;
		const grip = document.createElement("i");
		grip.title = `Drag to reorder ${name}`;
		grip.append(icon(gripIcon));
		select.append(grip, text);

		const item = document.createElement("li");
		if (layer.hidden) item.dataset.hidden = "";
		const toggle = button("", `${layer.hidden ? "Show" : "Hide"} ${name}`, () =>
			send("toggle-hidden", { id }),
		);
		toggle.append(icon(layer.hidden ? eyeOffIcon : eyeIcon));
		item.append(
			select,
			toggle,
			button("✕", `Remove ${name}`, () => send("remove", { id })),
		);
		if (layer.kind === "group") {
			const children = document.createElement("ol");
			children.append(
				...(layer.children as Layer[]).map((child) =>
					this.#item(child, selection, (by) =>
						send("move", { id: child.id, by: -by }),
					),
				),
			);
			item.append(children);
		}
		this.#sortable(item, grip, move);
		return item;
	}

	#sortable(
		item: HTMLLIElement,
		grip: HTMLElement,
		move: (by: number) => void,
	): void {
		let moved = false;
		grip.addEventListener("click", (event) => {
			if (moved) event.stopPropagation();
		});
		grip.addEventListener("pointerdown", (start) => {
			if (start.button !== 0) return;
			moved = false;
			grip.setPointerCapture(start.pointerId);
			const list = item.parentElement!;
			const box = item.getBoundingClientRect();
			const slot = document.createElement("li");
			slot.dataset.slot = "";
			slot.style.blockSize = `${box.height}px`;
			const others = [...list.children].filter((other) => other !== item);
			const from = [...list.children].indexOf(item);
			const end = new AbortController();
			const { signal } = end;

			const drag = ({ clientY }: PointerEvent) => {
				const by = clientY - start.clientY;
				if (!moved && Math.abs(by) <= 3) return;
				if (!moved) {
					moved = true;
					item.dataset.dragged = "";
					item.style.left = `${box.left}px`;
					item.style.width = `${box.width}px`;
					item.before(slot);
				}
				item.style.top = `${box.top + by}px`;
				const center = box.top + by + box.height / 2;
				const next = others.find((other) => {
					const { top, height } = other.getBoundingClientRect();
					return center < top + height / 2;
				});
				if (next) next.before(slot);
				else list.append(slot);
				slot.scrollIntoView({ block: "nearest" });
			};
			const stop = () => {
				end.abort();
				slot.remove();
				delete item.dataset.dragged;
				item.removeAttribute("style");
			};
			grip.addEventListener("pointermove", drag, { signal });
			grip.addEventListener("lostpointercapture", stop, { signal });
			grip.addEventListener(
				"pointerup",
				() => {
					const to = [...list.children]
						.filter((other) => other !== item)
						.indexOf(slot);
					stop();
					if (moved && to !== from) move(from - to);
				},
				{ signal },
			);
		});
	}
}

customElements.define("layer-list", LayerList);
