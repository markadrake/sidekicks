import { api, type Design, type ImageFile, type Layer } from "./api.js";
import type { DesignCanvas } from "./design-canvas.js";
import "./design-canvas.js";
import { find, shadow } from "./element.js";
import type { LayerList } from "./layer-list.js";
import "./layer-list.js";
import type { LayerSettings } from "./layer-settings.js";
import "./layer-settings.js";
import { platforms, sizeOf } from "./platforms.js";
import {
	canvasHeight,
	canvasWidth,
	drawImage,
	type Sources,
	toFile,
} from "./render.js";
import type { SavedDesigns } from "./saved-designs.js";
import "./saved-designs.js";

const blank = (): Design => ({
	title: "",
	description: "",
	platform: "x",
	ratio: "4:5",
	images: [{ background: { kind: "solid", color: "#ffffff" }, layers: [] }],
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
			<button type="button" name="download">Download</button>
			<button type="button" name="copy">Copy image</button>
		</header>
		<nav aria-label="Layers and saved designs">
			<section>
				<menu>
					<li><button type="button" name="add-text">Add text</button></li>
					<li><button type="button" name="add-image">Add image</button></li>
				</menu>
				<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden>
				<layer-list></layer-list>
			</section>
			<saved-designs></saved-designs>
		</nav>
		<design-canvas></design-canvas>
		<aside aria-label="Settings">
			<label>Background <input type="color" name="background"></label>
			<layer-settings></layer-settings>
		</aside>`,
	);
	#canvas = find<DesignCanvas>(this.#root, "design-canvas");
	#layers = find<LayerList>(this.#root, "layer-list");
	#settings = find<LayerSettings>(this.#root, "layer-settings");
	#saved = find<SavedDesigns>(this.#root, "saved-designs");
	#file = find<HTMLInputElement>(this.#root, "input[type=file]");
	#design = blank();
	#selection = new Set<string>();
	#sources: Sources = new Map();
	#savedState = JSON.stringify(this.#design);

	constructor() {
		super();
		const platform = this.#field<HTMLSelectElement>("platform");
		for (const [value, { label }] of Object.entries(platforms))
			platform.add(new Option(label, value));

		this.#on("platform", "change", () =>
			this.#resize(platform.value as Design["platform"], this.#design.ratio),
		);
		this.#on("ratio", "change", () =>
			this.#resize(
				this.#design.platform,
				this.#field("ratio").value as Design["ratio"],
			),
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
		this.#on("download", "click", () => this.#attempt(() => this.#download()));
		this.#on("add-text", "click", () => this.#addText());
		this.#on("add-image", "click", () => this.#file.click());
		this.#file.addEventListener("change", () =>
			this.#attempt(async () => {
				const [file] = this.#file.files ?? [];
				this.#file.value = "";
				if (file) await this.#addImage(file);
			}),
		);

		for (const element of [this.#canvas, this.#layers])
			this.#listen<{ id?: string; add: boolean }>(
				element,
				"select",
				({ id, add }) => this.#select(id, add),
			);
		for (const element of [this.#canvas, this.#settings])
			this.#listen(element, "edit", () => this.#show());
		this.#listen<string>(this.#settings, "align", (edge) => this.#align(edge));
		this.#listen<{ from: number; to: number }>(
			this.#layers,
			"move",
			({ from, to }) => {
				const { layers } = this.#image;
				layers.splice(to, 0, ...layers.splice(from, 1));
				this.#show();
			},
		);
		this.#listen<{ id: string }>(this.#layers, "remove", ({ id }) => {
			this.#image.layers = this.#image.layers.filter(
				(layer) => layer.id !== id,
			);
			this.#selection.delete(id);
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
		window.addEventListener("beforeunload", (event) => {
			if (this.#isChanged()) event.preventDefault();
		});

		this.#start(this.#design);
		this.#attempt(() => this.#list());
	}

	get #image() {
		return this.#design.images[0]!;
	}

	#field<Type extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(
		name: string,
	): Type {
		return find<Type>(this.#root, `[name="${name}"]`);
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
		for (const [name, value] of Object.entries({
			platform,
			ratio,
			title,
			description,
			background: this.#image.background.color,
		})) {
			const field = this.#field(name);
			if (field.value !== value) field.value = value;
		}
		this.#canvas.show({
			image: this.#image,
			height: canvasHeight(sizeOf(this.#design)),
			sources: this.#sources,
			selection: this.#selection,
		});
		this.#layers.show(this.#image.layers, this.#selection);
		this.#settings.show(this.#selected());
	}

	#selected(): Layer[] {
		return this.#image.layers.filter((layer) => this.#selection.has(layer.id));
	}

	#select(id?: string, add = false): void {
		if (id && add && this.#selection.has(id)) this.#selection.delete(id);
		else {
			if (!add) this.#selection.clear();
			if (id) this.#selection.add(id);
		}
		this.#show();
	}

	#resize(platform: Design["platform"], ratio: Design["ratio"]): void {
		const before = canvasHeight(sizeOf(this.#design));
		this.#design.platform = platform;
		this.#design.ratio = platforms[platform].sizes[ratio] ? ratio : "4:5";
		const shift = (canvasHeight(sizeOf(this.#design)) - before) / 2;
		for (const layer of this.#image.layers) layer.y += shift;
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
		const height = canvasHeight(sizeOf(this.#design));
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
		const bounds = layers.map((layer) => this.#canvas.bounds(layer));
		const left = Math.min(...bounds.map((box) => box.left));
		const right = Math.max(...bounds.map((box) => box.right));
		const top = Math.min(...bounds.map((box) => box.top));
		const bottom = Math.max(...bounds.map((box) => box.bottom));
		const height = canvasHeight(sizeOf(this.#design));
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
				layers.flatMap((layer) =>
					layer.kind === "image" ? [layer.imageId] : [],
				),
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
			for (const layer of layers) {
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

	#draw(): Promise<HTMLCanvasElement> {
		return drawImage(this.#image, sizeOf(this.#design), this.#sources);
	}

	async #copy(): Promise<void> {
		this.#say("Copying…");
		const { width, height } = sizeOf(this.#design);
		const { label, maxBytes } = platforms[this.#design.platform];
		const png = this.#draw().then((canvas) => toFile(canvas, "image/png"));
		await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
		const { size } = await png;
		this.#say(
			size > maxBytes
				? `Copied, but at ${megabytes(size)} it may be over ${label}'s ${megabytes(maxBytes)} limit. Download makes a smaller JPEG.`
				: `Copied ${width} × ${height}, ${megabytes(size)}`,
		);
	}

	async #download(): Promise<void> {
		this.#say("Preparing…");
		const { platform, ratio, title } = this.#design;
		const { width, height } = sizeOf(this.#design);
		const canvas = await this.#draw();
		let file = await toFile(canvas, "image/png");
		if (file.size > platforms[platform].maxBytes)
			file = await toFile(canvas, "image/jpeg");
		const link = document.createElement("a");
		const extension = file.type === "image/png" ? "png" : "jpg";
		link.href = URL.createObjectURL(file);
		link.download = `${title.trim() || "Untitled"} ${platform} ${ratio.replace(":", "x")}.${extension}`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		this.#say(
			`Downloaded ${width} × ${height} ${extension.toUpperCase()}, ${megabytes(file.size)}`,
		);
	}
}

customElements.define("ad-creative-designer", AdCreativeDesigner);
