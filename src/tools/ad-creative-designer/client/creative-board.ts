import type { DesignImage, Layer, RiveLayer } from "./api.js";
import { DesignCanvas } from "./design-canvas.js";
import { button, dropdown, find, icon, shadow } from "./element.js";
import { leavesOf } from "./group.js";
import { maxCreatives, platforms, sizeOf } from "./platforms.js";
import { canvasWidth, type Sources } from "./render.js";

export type Board = {
	images: DesignImage[];
	current: number;
	warning: string;
	sources: Sources;
	selection: Set<string>;
	heightOf: (image: DesignImage) => number;
};

const roomAround = { width: 64, height: 184 };

const copyIcon =
	"M9 4h6v3H9zM9 5.5H6.5A1.5 1.5 0 0 0 5 7v12a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V7a1.5 1.5 0 0 0-1.5-1.5H15";
const duplicateIcon =
	"M15 12v6M12 15h6M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2";
const downloadIcon = "M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14";
const playIcon = "M7 4.5v15l12-7.5z";
const pauseIcon = "M8 5v14M16 5v14";

const rivesOf = (image: DesignImage) =>
	leavesOf(image.layers).filter(
		(layer): layer is RiveLayer => layer.kind === "rive" && !layer.hidden,
	);

class Creative {
	readonly canvas = new DesignCanvas();
	readonly item = document.createElement("li");
	readonly #name = document.createElement("input");
	readonly #platform = document.createElement("select");
	readonly #ratio = document.createElement("select");
	#ratiosOf: DesignImage["platform"] | undefined;
	#image: DesignImage | undefined;
	readonly #earlier: HTMLButtonElement;
	readonly #later: HTMLButtonElement;
	readonly #remove: HTMLButtonElement;
	readonly #duplicate: HTMLButtonElement;
	readonly #play: HTMLButtonElement;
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
		this.#duplicate = button("", "Duplicate this creative", () =>
			send("duplicate", { index: position() }),
		);
		this.#duplicate.append(icon(duplicateIcon));
		this.#play = button("", "Play", () => {
			if (!this.#image) return;
			const rives = rivesOf(this.#image);
			if (this.#playing()) {
				this.canvas.stopRive();
				this.#showPlay();
				return;
			}
			send("select", { index: position(), add: false });
			void Promise.all(rives.map((layer) => this.canvas.playRive(layer))).then(
				() => this.#showPlay(),
				(error: unknown) =>
					send("rive-error", {
						message: error instanceof Error ? error.message : String(error),
					}),
			);
		});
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
		for (const [value, { label }] of Object.entries(platforms))
			this.#platform.add(new Option(label, value));
		for (const [select, key, label] of [
			[this.#platform, "platform", "Platform"],
			[this.#ratio, "ratio", "Ratio"],
		] as const) {
			select.name = key;
			select.title = label;
			select.addEventListener("change", () =>
				send("resize", { index: position(), [key]: select.value }),
			);
		}
		const copy = button("", "Copy this creative", () => {});
		copy.append(icon(copyIcon));
		const choices = dropdown(
			copy,
			(
				[
					["Copy as image", "copy"],
					["Copy as creative", "copy-creative"],
				] as const
			).map(([label, name]) =>
				button(label, label, () => send(name, { index: position() })),
			),
		);
		const download = button("", "Download this creative", () =>
			send("download", { index: position() }),
		);
		download.append(icon(downloadIcon));
		const share = document.createElement("span");
		share.append(copy, download, choices);
		const menu = document.createElement("menu");
		menu.append(
			this.#platform,
			this.#ratio,
			share,
			this.#duplicate,
			this.#earlier,
			this.#later,
			this.#remove,
		);
		const title = document.createElement("header");
		title.append(this.#name, this.#play);
		this.item.append(title, this.canvas, menu);
		this.canvas.addEventListener("rive-time", () => this.#showPlay());
		new IntersectionObserver(([entry]) => {
			if (entry?.isIntersecting || !this.#playing()) return;
			this.canvas.stopRive();
			this.#showPlay();
			send("rive-paused", {});
		}).observe(this.canvas);
		this.canvas.addEventListener("select", (event) =>
			send("select", {
				...(event as CustomEvent<object>).detail,
				index: position(),
			}),
		);
		this.canvas.addEventListener("edit", () => send("edit", {}));
		this.canvas.addEventListener("words", (event) =>
			send("words", { ...(event as CustomEvent<object>).detail }),
		);
		for (const name of [
			"rive-time",
			"rive-kind",
			"rive-error",
			"rive-span",
			"rive-clock",
		])
			this.canvas.addEventListener(name, (event) =>
				send(name, { ...(event as CustomEvent<object>).detail }),
			);
		this.canvas.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			const { clientX: x, clientY: y } = event;
			const open = () => send("menu", { index: position(), x, y });
			if (event.buttons)
				window.addEventListener("pointerup", () => setTimeout(open), {
					once: true,
				});
			else open();
		});
	}

	show(
		board: Board,
		image: DesignImage,
		index: number,
		room: { width: number; height: number },
		zoom: number,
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
		this.#duplicate.disabled = images.length >= maxCreatives;
		this.#showSize(image, index);
		this.#play.hidden = image.medium !== "video" || !rivesOf(image).length;

		const height = board.heightOf(image);
		const scale =
			zoom *
			Math.max(0.05, Math.min(room.width / canvasWidth, room.height / height));
		if (!isCurrent) this.canvas.stopRive();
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
		this.#showPlay();
	}

	#playing(): boolean {
		return (
			!!this.#image &&
			rivesOf(this.#image).some(({ id }) => this.canvas.isRivePlaying(id))
		);
	}

	#showPlay(): void {
		const playing = this.#playing();
		const label = playing ? "Pause" : "Play";
		this.#play.ariaLabel = label;
		this.#play.title = label;
		this.#play.ariaPressed = String(playing);
		this.#play.replaceChildren(icon(playing ? pauseIcon : playIcon));
	}

	#showSize(image: DesignImage, index: number): void {
		const { platform, ratio } = image;
		if (this.#ratiosOf !== platform) {
			this.#ratiosOf = platform;
			this.#ratio.replaceChildren(
				...Object.keys(platforms[platform].sizes).map(
					(value) => new Option(value, value),
				),
			);
		}
		if (this.#platform.value !== platform) this.#platform.value = platform;
		if (this.#ratio.value !== ratio) this.#ratio.value = ratio;
		const { width, height } = sizeOf(image);
		this.#platform.ariaLabel = `Platform of creative ${index + 1}`;
		this.#ratio.ariaLabel = `Ratio of creative ${index + 1}`;
		this.#ratio.title = `Ratio: ${width} × ${height} pixels`;
	}
}

const minZoom = 0.25;
const maxZoom = 4;

export class CreativeBoard extends HTMLElement {
	#root = shadow(this, "creative-board.css", "<p role='status'></p><ol></ol>");
	#list = find(this.#root, "ol");
	#creatives = new Map<DesignImage, Creative>();
	#order: DesignImage[] = [];
	#board: Board | undefined;
	#zoom = 1;
	#pinch = 1;

	constructor() {
		super();
		new ResizeObserver(() => this.#paint()).observe(this.#list);
		this.#list.addEventListener(
			"wheel",
			(event) => {
				if (!event.ctrlKey) return;
				event.preventDefault();
				this.#zoomTo(this.#zoom * Math.exp(-event.deltaY * 0.01), event);
			},
			{ passive: false },
		);
		this.#list.addEventListener("gesturestart", (event) => {
			event.preventDefault();
			this.#pinch = this.#zoom;
		});
		this.#list.addEventListener("gesturechange", (event) => {
			event.preventDefault();
			const { scale, clientX, clientY } = event as Event & {
				scale: number;
				clientX: number;
				clientY: number;
			};
			this.#zoomTo(this.#pinch * scale, { clientX, clientY });
		});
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
			insert.disabled = board.images.length >= maxCreatives;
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

	boxOf(layer: Layer) {
		return this.#canvas().boxOf(layer);
	}

	playRive(layer: RiveLayer): Promise<void> {
		return this.#canvas().playRive(layer);
	}

	pauseRive(id: string): number | undefined {
		return this.#canvas().pauseRive(id);
	}

	isRivePlaying(id: string): boolean {
		return this.#canvas().isRivePlaying(id);
	}

	riveKind(id: string): "linear" | "stateMachine" | undefined {
		return this.#canvas().riveKind(id);
	}

	riveStills(image: DesignImage): Map<string, string> {
		return this.#creatives.get(image)?.canvas.riveStills() ?? new Map();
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

	#zoomTo(wanted: number, at: { clientX: number; clientY: number }): void {
		const zoom = Math.min(maxZoom, Math.max(minZoom, wanted));
		if (zoom === this.#zoom) return;
		const list = this.#list;
		const box = list.getBoundingClientRect();
		const x = at.clientX - box.left;
		const y = at.clientY - box.top;
		const change = zoom / this.#zoom;
		const left = (list.scrollLeft + x) * change - x;
		const top = (list.scrollTop + y) * change - y;
		this.#zoom = zoom;
		this.#paint();
		list.scrollTo({ left, top });
	}

	#paint(): void {
		const board = this.#board;
		if (!board) return;
		const room = {
			width: this.#list.clientWidth - roomAround.width,
			height: this.#list.clientHeight - roomAround.height,
		};
		board.images.forEach((image, index) => {
			this.#creatives.get(image)?.show(board, image, index, room, this.#zoom);
		});
	}
}

customElements.define("creative-board", CreativeBoard);
