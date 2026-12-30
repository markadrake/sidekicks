import {
	api,
	type Design,
	type DesignImage,
	type ImageFile,
	type AnyLayer,
	type GroupLayer,
	type Layer,
	type PaletteColor,
} from "./api.js";
import { type ColorPalette, offerColors } from "./color-palette.js";
import "./color-palette.js";
import type { CreativeBoard } from "./creative-board.js";
import "./creative-board.js";
import { find, shadow } from "./element.js";
import type { GradientList } from "./gradient-list.js";
import "./gradient-list.js";
import type { LayerList } from "./layer-list.js";
import "./layer-list.js";
import { canNest, siblingsOf, withChildren } from "./layers.js";
import type { LayerSettings } from "./layer-settings.js";
import "./layer-settings.js";
import { platforms, ratioOf, sizeOf, warningFor } from "./platforms.js";
import {
	canvasHeight,
	canvasWidth,
	drawImage,
	type Sources,
	toFile,
} from "./render.js";
import type { PostPreview } from "./post-preview.js";
import "./post-preview.js";
import type { SavedDesigns } from "./saved-designs.js";
import "./saved-designs.js";

const blankImage = (): DesignImage => ({
	background: { kind: "solid", color: "#ffffff" },
	layers: [],
});

const blank = (): Design => ({
	title: "",
	description: "",
	platform: "x",
	ratio: "4:5",
	images: [blankImage()],
});

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

function readAsDataUrl(file: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

function toImageFile(source: string): ImageFile {
	const [head, data] = source.split(",") as [string, string];
	return {
		mediaType: head.slice(5, head.indexOf(";")) as ImageFile["mediaType"],
		data,
	};
}

class AdCreativeDesigner extends HTMLElement {
	#root = shadow(
		this,
		"ad-creative-designer.css",
		`<header>
			<label>Platform <select name="platform"></select></label>
			<label>Ratio <select name="ratio"></select></label>
			<label>Title <input name="title"></label>
			<label>Description <input name="description" placeholder="What this design is good for"></label>
			<button type="button" name="new">New</button>
			<button type="button" name="save">Save</button>
			<output></output>
			<button type="button" name="preview" aria-pressed="false">Preview post</button>
			<button type="button" name="download-all">Download all</button>
			<button type="button" name="download">Download</button>
			<button type="button" name="copy">Copy image</button>
		</header>
		<nav aria-label="Layers and saved designs">
			<section>
				<menu>
					<li><button type="button" name="add-text">Add text</button></li>
					<li><button type="button" name="add-image">Add image</button></li>
					<li><button type="button" name="add-shape">Add shape</button></li>
					<li><button type="button" name="add-pattern">Add pattern</button></li>
				</menu>
				<menu aria-label="Stack selected layers">
					<li><button type="button" name="stack-column">Stack in column</button></li>
					<li><button type="button" name="stack-row">Stack in row</button></li>
					<li><button type="button" name="unstack">Unstack</button></li>
				</menu>
				<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden>
				<layer-list></layer-list>
			</section>
			<saved-designs></saved-designs>
		</nav>
		<creative-board></creative-board>
		<post-preview hidden></post-preview>
		<aside aria-label="Settings">
			<layer-settings></layer-settings>
			<label>This creative's ratio <select name="image-ratio"></select></label>
			<label>Background <input type="color" name="background"></label>
			<gradient-list></gradient-list>
			<color-palette></color-palette>
		</aside>`,
	);
	#board = find<CreativeBoard>(this.#root, "creative-board");
	#layers = find<LayerList>(this.#root, "layer-list");
	#settings = find<LayerSettings>(this.#root, "layer-settings");
	#gradients = find<GradientList>(this.#root, "gradient-list");
	#palette = find<ColorPalette>(this.#root, "color-palette");
	#preview = find<PostPreview>(this.#root, "post-preview");
	#colors: PaletteColor[] = [];
	#saved = find<SavedDesigns>(this.#root, "saved-designs");
	#file = find<HTMLInputElement>(this.#root, "input[type=file]");
	#design = blank();
	#current = 0;
	#selection = new Set<string>();
	#sources: Sources = new Map();
	#savedState = JSON.stringify(this.#design);

	constructor() {
		super();
		const platform = this.#field<HTMLSelectElement>("platform");
		for (const [value, { label }] of Object.entries(platforms))
			platform.add(new Option(label, value));

		this.#on("platform", "change", () =>
			this.#resize((design) => {
				const { sizes } = platforms[platform.value as Design["platform"]];
				design.platform = platform.value as Design["platform"];
				if (!sizes[design.ratio]) design.ratio = "4:5";
				for (const image of design.images)
					if (image.ratio && !sizes[image.ratio]) delete image.ratio;
			}),
		);
		this.#on("ratio", "change", () =>
			this.#resize((design) => {
				design.ratio = this.#field("ratio").value as Design["ratio"];
			}),
		);
		this.#on("image-ratio", "change", () =>
			this.#resize(() => {
				const { value } = this.#field("image-ratio");
				if (value) this.#image.ratio = value as Design["ratio"];
				else delete this.#image.ratio;
			}),
		);
		for (const name of ["title", "description"] as const)
			this.#on(name, "input", () => {
				this.#design[name] = this.#field(name).value;
			});
		this.#on("background", "input", () => {
			this.#image.background.color = this.#field("background").value;
			this.#show();
		});

		this.#on("new", "click", () => {
			if (this.#mayDiscard()) this.#start(blank());
		});
		this.#on("save", "click", () => this.#attempt(() => this.#save()));
		this.#on("copy", "click", () => this.#attempt(() => this.#copy()));
		this.#on("download", "click", () =>
			this.#attempt(() => this.#download(this.#image)),
		);
		this.#on("download-all", "click", () =>
			this.#attempt(async () => {
				for (const image of [...this.#design.images])
					await this.#download(image);
				this.#say(`Downloaded ${this.#design.images.length} images`);
			}),
		);
		this.#on("add-text", "click", () => this.#addText());
		this.#on("add-shape", "click", () =>
			this.#add({
				kind: "shape",
				id: crypto.randomUUID(),
				x: 0,
				y: 0,
				width: 400,
				height: 400,
				rotation: 0,
				shape: "rectangle",
				fill: { kind: "solid", color: "#0b6e4f", opacity: 1 },
			}),
		);
		this.#on("add-pattern", "click", () =>
			this.#add({
				kind: "pattern",
				id: crypto.randomUUID(),
				x: 0,
				y: 0,
				width: canvasWidth,
				height: this.#heightOf(this.#image),
				rotation: 0,
				tileSize: 98,
				border: 2,
				density: 0.7,
				seed: 1,
				colors: ["#c85535", "#e88d3c", "#48a08e", "#4aa8c4", "#ffffff"],
			}),
		);
		for (const direction of ["column", "row"] as const)
			this.#on(`stack-${direction}`, "click", () =>
				this.#attempt(async () => this.#stack(direction)),
			);
		this.#on("unstack", "click", () => this.#unstack());
		this.#on("add-image", "click", () => this.#file.click());
		this.#file.addEventListener("change", () =>
			this.#attempt(async () => {
				const [file] = this.#file.files ?? [];
				this.#file.value = "";
				if (file) await this.#addImage(file);
			}),
		);

		this.#listen<{ id?: string; add: boolean; index: number }>(
			this.#board,
			"select",
			({ id, add, index }) => {
				const isOther = index !== this.#current;
				if (isOther) this.#current = index;
				this.#select(id, add && !isOther);
			},
		);
		this.#listen<{ id: string; add: boolean }>(
			this.#layers,
			"select",
			({ id, add }) => this.#select(id, add),
		);
		for (const element of [this.#board, this.#settings, this.#gradients])
			this.#listen(element, "edit", () => this.#show());
		this.#listen<string>(this.#settings, "align", (edge) => this.#align(edge));
		this.#listen<{ id: string; by: number }>(
			this.#layers,
			"move",
			({ id, by }) => {
				const siblings = siblingsOf(this.#image.layers, id) ?? [];
				const from = siblings.findIndex((layer) => layer.id === id);
				siblings.splice(from + by, 0, ...siblings.splice(from, 1));
				this.#show();
			},
		);
		this.#listen<{ id: string }>(this.#layers, "remove", ({ id }) => {
			const siblings = siblingsOf(this.#image.layers, id) ?? [];
			const [removed] = siblings.splice(
				siblings.findIndex((layer) => layer.id === id),
				1,
			);
			for (const layer of removed ? withChildren(removed) : [])
				this.#selection.delete(layer.id);
			this.#show();
		});
		this.#listen<{ id: string }>(this.#saved, "open", ({ id }) =>
			this.#attempt(() => this.#openCopy(id)),
		);
		this.#listen<{ id: string; title: string }>(
			this.#saved,
			"delete",
			({ id, title }) => this.#attempt(() => this.#delete(id, title)),
		);
		this.#listen<{ index: number }>(this.#board, "add", ({ index }) => {
			this.#design.images.splice(index, 0, blankImage());
			this.#goTo(index);
		});
		this.#listen<{ from: number; to: number }>(
			this.#board,
			"move",
			({ from, to }) => {
				const { images } = this.#design;
				const shown = this.#image;
				images.splice(to, 0, ...images.splice(from, 1));
				this.#current = images.indexOf(shown);
				this.#show();
				this.#board.reveal(this.#current);
			},
		);
		this.#listen<{ index: number }>(this.#board, "remove", ({ index }) => {
			const { images } = this.#design;
			if (
				images[index]?.layers.length &&
				!confirm(`Remove creative ${index + 1} and its layers?`)
			)
				return;
			const shown = this.#image;
			images.splice(index, 1);
			if (images.includes(shown)) {
				this.#current = images.indexOf(shown);
				this.#show();
			} else this.#goTo(Math.min(index, images.length - 1));
		});
		this.#on("preview", "click", () => {
			this.#preview.hidden = !this.#preview.hidden;
			this.#board.hidden = !this.#preview.hidden;
			this.#button("preview").ariaPressed = String(!this.#preview.hidden);
			this.#show();
		});
		this.#listen<PaletteColor[]>(this.#palette, "change", (colors) =>
			this.#attempt(async () =>
				this.#showPalette((await api.savePalette(colors)).colors),
			),
		);
		this.#listen<string>(this.#palette, "pick", (color) => this.#pick(color));
		window.addEventListener("paste", (event) => this.#paste(event));
		window.addEventListener("beforeunload", (event) => {
			if (this.#isChanged()) event.preventDefault();
		});

		this.#start(this.#design);
		this.#attempt(() => this.#list());
		this.#attempt(async () =>
			this.#showPalette((await api.getPalette()).colors),
		);
	}

	get #image() {
		return this.#design.images[this.#current]!;
	}

	#field<Type extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(
		name: string,
	): Type {
		return find<Type>(this.#root, `[name="${name}"]`);
	}

	#button(name: string): HTMLButtonElement {
		return find<HTMLButtonElement>(this.#root, `[name="${name}"]`);
	}

	#on(name: string, type: string, listener: () => void): void {
		this.#field(name).addEventListener(type, listener);
	}

	#listen<Detail>(
		element: HTMLElement,
		type: string,
		listener: (detail: Detail) => void,
	): void {
		element.addEventListener(type, (event) =>
			listener((event as CustomEvent<Detail>).detail),
		);
	}

	#say(message: string): void {
		find(this.#root, "output").textContent = message;
	}

	async #attempt(action: () => Promise<void>): Promise<void> {
		try {
			await action();
		} catch (cause) {
			this.#say(cause instanceof Error ? cause.message : String(cause));
		}
	}

	#isChanged(): boolean {
		const { id, ...content } = this.#design;
		return JSON.stringify(content) !== this.#savedState;
	}

	#mayDiscard(): boolean {
		return !this.#isChanged() || confirm("Discard your unsaved changes?");
	}

	#markSaved(): void {
		const { id, ...content } = this.#design;
		this.#savedState = JSON.stringify(content);
	}

	#start(design: Design): void {
		this.#design = design;
		this.#current = 0;
		this.#selection.clear();
		this.#markSaved();
		this.#say("");
		this.#show();
	}

	#show(): void {
		const { platform, ratio, title, description } = this.#design;
		const ratios = this.#field<HTMLSelectElement>("ratio");
		ratios.replaceChildren(
			...Object.entries(platforms[platform].sizes).map(
				([value, { width, height }]) =>
					new Option(`${value} (${width} × ${height})`, value),
			),
		);
		this.#field<HTMLSelectElement>("image-ratio").replaceChildren(
			new Option(`Same as post (${ratio})`, ""),
			...Object.keys(platforms[platform].sizes).map(
				(value) => new Option(value, value),
			),
		);
		this.#field("download-all").hidden = this.#design.images.length === 1;
		for (const [name, value] of Object.entries({
			platform,
			ratio,
			"image-ratio": this.#image.ratio ?? "",
			title,
			description,
			background: this.#image.background.color,
		})) {
			const field = this.#field(name);
			if (field.value !== value) field.value = value;
		}
		this.#board.show({
			images: this.#design.images,
			current: this.#current,
			limit: platforms[platform].maxImages,
			warning: warningFor(this.#design),
			sources: this.#sources,
			selection: this.#selection,
			heightOf: (image) => this.#heightOf(image),
		});
		if (!this.#preview.hidden)
			this.#preview.show({
				platform,
				images: this.#design.images,
				sources: this.#sources,
				heightOf: (image) => this.#heightOf(image),
			});
		this.#layers.show(this.#image.layers, this.#selection);
		const selected = this.#selected();
		const child = this.#selectedChild();
		this.#settings.show(child ? [child] : selected, Boolean(child));
		for (const direction of ["column", "row"])
			this.#button(`stack-${direction}`).disabled = selected.length < 2;
		this.#button("unstack").disabled =
			selected.length !== 1 || selected[0]?.kind !== "group";
		this.#gradients.show(this.#image);
		this.#offerColors();
	}

	#heightOf(image: DesignImage): number {
		return canvasHeight(sizeOf(this.#design, image));
	}

	#pick(color: string): void {
		let focused = this.#root.activeElement;
		while (focused?.shadowRoot?.activeElement)
			focused = focused.shadowRoot.activeElement;
		if (focused instanceof HTMLInputElement && focused.type === "color") {
			focused.value = color;
			focused.dispatchEvent(new Event("input", { bubbles: true }));
			return;
		}
		const child = this.#selectedChild();
		const chosen = child ? [child] : this.#selected();
		for (const layer of chosen) {
			if (layer.kind === "text") layer.color = color;
			if (layer.kind === "shape" || layer.kind === "group")
				layer.fill = { kind: "solid", color, opacity: 1 };
		}
		if (!chosen.length) this.#image.background.color = color;
		this.#show();
	}

	#showPalette(colors: PaletteColor[]): void {
		this.#colors = colors;
		this.#palette.show(colors);
		this.#offerColors();
	}

	#offerColors(root = this.#root): void {
		offerColors(root, this.#colors);
		for (const element of root.querySelectorAll("*"))
			if (
				element.shadowRoot &&
				element !== this.#palette &&
				element !== this.#board &&
				element !== this.#preview
			)
				this.#offerColors(element.shadowRoot);
	}

	#goTo(index: number): void {
		this.#current = index;
		this.#selection.clear();
		this.#show();
		this.#board.reveal(index);
	}

	#paste(event: ClipboardEvent): void {
		const { files = [], types = [] } = event.clipboardData ?? {};
		const images = [...files].filter((file) => file.type.startsWith("image/"));
		const target = event.composedPath()[0];
		const isTyping =
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLInputElement;
		if (!images.length || (isTyping && types.includes("text/plain"))) return;
		event.preventDefault();
		this.#attempt(async () => {
			for (const file of images) await this.#addImage(file);
		});
	}

	#selected(): Layer[] {
		return this.#image.layers.filter((layer) => this.#selection.has(layer.id));
	}

	#selectedChild(): AnyLayer | undefined {
		return this.#image.layers
			.flatMap((layer) => withChildren(layer).slice(1))
			.find((layer) => this.#selection.has(layer.id));
	}

	#stack(direction: GroupLayer["direction"]): void {
		const chosen = this.#selected();
		const children = chosen.filter(canNest);
		if (children.length !== chosen.length)
			throw new Error("Stacks can only be nested one level deep");
		const boxes = new Map(
			children.map((layer) => [layer.id, this.#board.bounds(layer)]),
		);
		const edge = direction === "column" ? "top" : "left";
		children.sort(
			(a, b) => (boxes.get(a.id)?.[edge] ?? 0) - (boxes.get(b.id)?.[edge] ?? 0),
		);
		const all = [...boxes.values()];
		const left = Math.min(...all.map((box) => box.left));
		const right = Math.max(...all.map((box) => box.right));
		const gap = 24;
		const group: GroupLayer = {
			kind: "group",
			id: crypto.randomUUID(),
			x: left,
			y: Math.min(...all.map((box) => box.top)),
			width:
				direction === "column"
					? right - left
					: children.reduce((sum, { width }) => sum + width + gap, -gap),
			rotation: 0,
			direction,
			gap,
			padding: 0,
			align: "center",
			children,
		};
		const { layers } = this.#image;
		const top = Math.max(...children.map((layer) => layers.indexOf(layer)));
		layers.splice(top + 1, 0, group);
		this.#image.layers = layers.filter((layer) => !boxes.has(layer.id));
		this.#select(group.id);
	}

	#unstack(): void {
		const [group] = this.#selected();
		if (group?.kind !== "group") return;
		const { layers } = this.#image;
		const children = group.children as Layer[];
		layers.splice(layers.indexOf(group), 1, ...children);
		this.#selection = new Set(children.map((layer) => layer.id));
		for (const child of children) {
			child.x = 0;
			child.y = 0;
		}
		this.#show();
		const isColumn = group.direction === "column";
		const sizes = children.map((child) => {
			const { top, bottom } = this.#board.bounds({ ...child, rotation: 0 });
			return { child, height: bottom - top };
		});
		const inner = isColumn
			? group.width - group.padding * 2
			: Math.max(...sizes.map(({ height }) => height));
		const share = { start: 0, center: 0.5, end: 1 }[group.align];
		let offset = group.padding;
		for (const { child, height } of sizes) {
			const across =
				group.padding + (inner - (isColumn ? child.width : height)) * share;
			child.x = group.x + (isColumn ? across : offset);
			child.y = group.y + (isColumn ? offset : across);
			offset += (isColumn ? height : child.width) + group.gap;
		}
		this.#show();
	}

	#select(id?: string, add = false): void {
		const isTop = this.#image.layers.some((layer) => layer.id === id);
		if (!isTop || this.#selectedChild()) add = false;
		if (id && add && this.#selection.has(id)) this.#selection.delete(id);
		else {
			if (!add) this.#selection.clear();
			if (id) this.#selection.add(id);
		}
		this.#show();
	}

	#resize(change: (design: Design) => void): void {
		const { images } = this.#design;
		const before = images.map((image) => this.#heightOf(image));
		change(this.#design);
		images.forEach((image, index) => {
			const shift = (this.#heightOf(image) - (before[index] ?? 0)) / 2;
			for (const layer of image.layers) layer.y += shift;
		});
		this.#show();
	}

	#add(layer: Layer): void {
		this.#image.layers.push(layer);
		this.#select(layer.id);
		this.#align("Center");
		this.#align("Middle");
	}

	#addText(): void {
		this.#add({
			kind: "text",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: 900,
			rotation: 0,
			text: "Your text",
			font: "Helvetica Neue",
			size: 120,
			weight: 700,
			color: "#1d2b36",
			align: "center",
			lineHeight: 1.1,
		});
		this.#settings.focusText();
	}

	async #addImage(file: File): Promise<void> {
		if (!this.#file.accept.split(",").includes(file.type))
			throw new Error("Use a PNG, JPEG, WebP or SVG image");
		const hash = await crypto.subtle.digest(
			"SHA-256",
			await file.arrayBuffer(),
		);
		const imageId = [...new Uint8Array(hash)]
			.map((byte) => byte.toString(16).padStart(2, "0"))
			.join("");
		const source = await readAsDataUrl(file);
		const picture = new Image();
		picture.src = source;
		await picture.decode().catch(() => {
			throw new Error(`${file.name} could not be read as an image`);
		});
		this.#sources.set(imageId, source);
		const height = this.#heightOf(this.#image);
		const shape = picture.naturalWidth / picture.naturalHeight || 1;
		this.#add({
			kind: "image",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: Math.min(canvasWidth, height * shape),
			rotation: 0,
			imageId,
			blur: 0,
		});
	}

	#align(edge: string): void {
		const layers = this.#selected();
		const bounds = layers.map((layer) => this.#board.bounds(layer));
		const left = Math.min(...bounds.map((box) => box.left));
		const right = Math.max(...bounds.map((box) => box.right));
		const top = Math.min(...bounds.map((box) => box.top));
		const bottom = Math.max(...bounds.map((box) => box.bottom));
		const height = this.#heightOf(this.#image);
		const shifts: Record<string, [x: number, y: number]> = {
			Left: [-left, 0],
			Center: [(canvasWidth - left - right) / 2, 0],
			Right: [canvasWidth - right, 0],
			Top: [0, -top],
			Middle: [0, (height - top - bottom) / 2],
			Bottom: [0, height - bottom],
		};
		const [x, y] = shifts[edge]!;
		for (const layer of layers) {
			layer.x += x;
			layer.y += y;
		}
		this.#show();
	}

	async #list(): Promise<void> {
		this.#saved.show((await api.listDesigns()).designs);
	}

	async #save(): Promise<void> {
		const design = this.#design;
		if (!design.title.trim()) {
			this.#field("title").focus();
			throw new Error("Add a title before saving");
		}
		const content = structuredClone(design);
		const imageIds = new Set(
			content.images.flatMap(({ layers }) =>
				layers
					.flatMap(withChildren)
					.flatMap((layer) => (layer.kind === "image" ? [layer.imageId] : [])),
			),
		);
		for (const id of imageIds)
			await api.uploadImage(toImageFile(this.#sources.get(id)!));
		design.id = (await api.saveDesign(content)).id;
		if (this.#design === design) {
			const { id, ...saved } = content;
			this.#savedState = JSON.stringify(saved);
		}
		this.#say("Saved");
		await this.#list();
	}

	async #openCopy(savedId: string): Promise<void> {
		if (!this.#mayDiscard()) return;
		const { id, ...design } = await api.getDesign(savedId);
		for (const { layers } of design.images) {
			for (const layer of layers.flatMap(withChildren)) {
				if (layer.kind !== "image" || this.#sources.has(layer.imageId))
					continue;
				const { mediaType, data } = await api.getImage(layer.imageId);
				this.#sources.set(layer.imageId, `data:${mediaType};base64,${data}`);
			}
		}
		this.#start({ ...design, title: `${design.title} copy` });
		this.#say(`Opened a copy of ${design.title}`);
	}

	async #delete(id: string, title: string): Promise<void> {
		if (!confirm(`Delete "${title}"? This cannot be undone.`)) return;
		await api.deleteDesign(id);
		if (this.#design.id === id) {
			this.#design.id = undefined;
			this.#savedState = "";
		}
		this.#say(`Deleted ${title}`);
		await this.#list();
	}

	#draw(image: DesignImage): Promise<HTMLCanvasElement> {
		return drawImage(image, sizeOf(this.#design, image), this.#sources);
	}

	async #copy(): Promise<void> {
		this.#say("Copying…");
		const { width, height } = sizeOf(this.#design, this.#image);
		const { label, maxBytes } = platforms[this.#design.platform];
		const png = this.#draw(this.#image).then((canvas) =>
			toFile(canvas, "image/png"),
		);
		await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
		const { size } = await png;
		this.#say(
			size > maxBytes
				? `Copied, but at ${megabytes(size)} it may be over ${label}'s ${megabytes(maxBytes)} limit. Download makes a smaller JPEG.`
				: `Copied ${width} × ${height}, ${megabytes(size)}`,
		);
	}

	async #download(image: DesignImage): Promise<void> {
		this.#say("Preparing…");
		const { platform, title, images } = this.#design;
		const { width, height } = sizeOf(this.#design, image);
		const position = images.length > 1 ? ` ${images.indexOf(image) + 1}` : "";
		const canvas = await this.#draw(image);
		let file = await toFile(canvas, "image/png");
		if (file.size > platforms[platform].maxBytes)
			file = await toFile(canvas, "image/jpeg");
		const link = document.createElement("a");
		const extension = file.type === "image/png" ? "png" : "jpg";
		link.href = URL.createObjectURL(file);
		link.download = `${title.trim() || "Untitled"}${position} ${platform} ${ratioOf(this.#design, image).replace(":", "x")}.${extension}`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		this.#say(
			`Downloaded ${width} × ${height} ${extension.toUpperCase()}, ${megabytes(file.size)}`,
		);
	}
}

customElements.define("ad-creative-designer", AdCreativeDesigner);
