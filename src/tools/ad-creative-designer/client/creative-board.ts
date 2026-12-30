import type { DesignImage, Layer } from "./api.js";
import { DesignCanvas } from "./design-canvas.js";
import { button, find, shadow } from "./element.js";
import { canvasWidth, type Sources } from "./render.js";

export type Board = {
	images: DesignImage[];
	current: number;
	limit: number;
	warning: string;
	sources: Sources;
	selection: Set<string>;
	heightOf: (image: DesignImage) => number;
};

const roomAround = { width: 64, height: 88 };

class Creative {
	readonly canvas = new DesignCanvas();
	readonly item = document.createElement("li");
	readonly #name = document.createElement("input");
	#image: DesignImage | undefined;
	readonly #earlier: HTMLButtonElement;
	readonly #later: HTMLButtonElement;
	readonly #remove: HTMLButtonElement;
	#painted = "";

	constructor(send: (name: string, detail: object) => void) {
		const position = () =>
			[...(this.item.parentElement?.querySelectorAll("li") ?? [])].indexOf(
				this.item,
			);
		const move = (step: number) => () => {
			const from = position();
			send("move", { from, to: from + step });
		};
		this.#earlier = button("←", "Move left", move(-1));
		this.#later = button("→", "Move right", move(1));
		this.#remove = button("✕", "Remove creative", () =>
			send("remove", { index: position() }),
		);
		this.#name.autocomplete = "off";
		this.#name.title = "Rename this creative";
		this.#name.addEventListener("input", () => {
			if (!this.#image) return;
			const name = this.#name.value.trim();
			if (name) this.#image.name = name;
			else delete this.#image.name;
			send("edit", {});
		});
		this.#name.addEventListener("keydown", ({ key }) => {
			if (key === "Enter") this.#name.blur();
		});
		const menu = document.createElement("menu");
		menu.append(
			this.#name,
			button("Copy", "Copy this creative", () =>
				send("copy", { index: position() }),
			),
			button("Download", "Download this creative", () =>
				send("download", { index: position() }),
			),
			this.#earlier,
			this.#later,
			this.#remove,
		);
		this.item.append(menu, this.canvas);
		this.canvas.addEventListener("select", (event) =>
			send("select", {
				...(event as CustomEvent<object>).detail,
				index: position(),
			}),
		);
		this.canvas.addEventListener("edit", () => send("edit", {}));
	}

	show(
		board: Board,
		image: DesignImage,
		index: number,
		room: { width: number; height: number },
	): void {
		const { images, current, sources } = board;
		const isCurrent = index === current;
		this.item.ariaCurrent = String(isCurrent);
		this.#image = image;
		this.#name.placeholder = `Creative ${index + 1}`;
		this.#name.ariaLabel = `Name of creative ${index + 1}`;
		const name = image.name ?? "";
		if (this.#name.value.trim() !== name) this.#name.value = name;
		this.#earlier.disabled = index === 0;
		this.#later.disabled = index === images.length - 1;
		this.#remove.disabled = images.length === 1;

		const height = board.heightOf(image);
		const scale = Math.max(
			0.05,
			Math.min(room.width / canvasWidth, room.height / height),
		);
		const state = JSON.stringify([isCurrent, height, scale]);
		if (!isCurrent && state === this.#painted) return;
		this.#painted = state;
		this.canvas.show({
			image,
			height,
			scale,
			sources,
			selection: isCurrent ? board.selection : new Set(),
		});
	}
}

export class CreativeBoard extends HTMLElement {
	#root = shadow(this, "creative-board.css", "<p role='status'></p><ol></ol>");
	#list = find(this.#root, "ol");
	#creatives = new Map<DesignImage, Creative>();
	#order: DesignImage[] = [];
	#board: Board | undefined;

	constructor() {
		super();
		new ResizeObserver(() => this.#paint()).observe(this.#list);
		this.#list.addEventListener("pointerdown", (event) => {
			if (event.target === this.#list)
				this.#send("select", { index: this.#board?.current, add: false });
		});
	}

	show(board: Board): void {
		this.#board = board;
		const status = find(this.#root, "p");
		if (status.textContent !== board.warning)
			status.textContent = board.warning;
		for (const image of this.#creatives.keys())
			if (!board.images.includes(image)) this.#creatives.delete(image);
		if (
			board.images.length !== this.#order.length ||
			board.images.some((image, index) => image !== this.#order[index])
		)
			this.#arrange(board.images);
		for (const insert of this.#list.querySelectorAll<HTMLButtonElement>(
			":scope > button",
		))
			insert.disabled = board.images.length >= board.limit;
		this.#paint();
	}

	reveal(index: number): void {
		this.#list
			.querySelectorAll("li")
			[index]?.scrollIntoView({ block: "nearest", inline: "center" });
	}

	bounds(layer: Layer) {
		return this.#canvas().bounds(layer);
	}

	heightOf(layer: Layer): number {
		return this.#canvas().heightOf(layer);
	}

	#canvas(): DesignCanvas {
		const { images = [], current = 0 } = this.#board ?? {};
		const image = images[current];
		const creative = image && this.#creatives.get(image);
		if (!creative) throw new Error("No creative is open");
		return creative.canvas;
	}

	#send(name: string, detail: object): void {
		this.dispatchEvent(new CustomEvent(name, { detail }));
	}

	#arrange(images: DesignImage[]): void {
		this.#order = [...images];
		this.#list.replaceChildren(
			...images.flatMap((image, index) => {
				let creative = this.#creatives.get(image);
				if (!creative) {
					creative = new Creative((name, detail) => this.#send(name, detail));
					this.#creatives.set(image, creative);
				}
				const isLast = index === images.length - 1;
				const insert = button(
					isLast ? "+ Add creative" : "+",
					isLast
						? "Add a creative at the end"
						: `Add a creative between ${index + 1} and ${index + 2}`,
					() => this.#send("add", { index: index + 1 }),
				);
				return [creative.item, insert];
			}),
		);
	}

	#paint(): void {
		const board = this.#board;
		if (!board) return;
		const room = {
			width: this.#list.clientWidth - roomAround.width,
			height: this.#list.clientHeight - roomAround.height,
		};
		board.images.forEach((image, index) => {
			this.#creatives.get(image)?.show(board, image, index, room);
		});
	}
}

customElements.define("creative-board", CreativeBoard);
