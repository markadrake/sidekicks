import type { Addable, AddMenu } from "./add-menu.js";
import {
	newSeed,
	pickCorner,
	pickedCorner,
	placeLine,
	removeCorner,
} from "./line-stroke.js";
import "./add-menu.js";
import {
	api,
	type Brand,
	type Design,
	type DesignImage,
	type Gradient,
	type IconLayer,
	type IconRequest,
	type ImageFile,
	type Layer,
	type LineLayer,
	type PaletteColor,
	type RiveLayer,
	type TextLayer,
	type TypeStyle,
} from "./api.js";
import { type ColorPalette, offerColors } from "./color-palette.js";
import "./color-palette.js";
import {
	type CopiedLayers,
	fromText,
	layersType,
	toText,
} from "./copied-creative.js";
import { svgFile } from "./svg-file.js";
import { findColors } from "./found-colors.js";
import type { CreativeBoard } from "./creative-board.js";
import "./creative-board.js";
import type { BrandManager } from "./brand-manager.js";
import "./brand-manager.js";
import { find, icon, shadow } from "./element.js";
import {
	imageTypes,
	readAsDataUrl,
	readImageSource,
	toImageFile,
	toSource,
} from "./image-file.js";
import type { IconPicker } from "./icon-picker.js";
import { iconKey, iconUrl, usesColor } from "./icon-source.js";
import "./icon-picker.js";
import { recordVideo } from "./film.js";
import {
	activeStop,
	fewestStops,
	gradientOf,
	gradientOn,
	pickedStop,
	pickStop,
	removeStop,
} from "./gradient.js";
import {
	type ChildItem,
	everyLayer,
	type GroupLayer,
	isGroup,
	type Item,
	leavesOf,
	parentOf,
} from "./group.js";
import { History } from "./history.js";
import { InstalledFonts } from "./installed-fonts.js";
import type { LayerList } from "./layer-list.js";
import "./layer-list.js";
import type { LayerSettings } from "./layer-settings.js";
import "./layer-settings.js";
import { maxCreatives, platforms, sizeOf, warningFor } from "./platforms.js";
import { describeRive, isRive, listRive, riveBytes } from "./rive-draw.js";
import {
	canvasHeight,
	canvasWidth,
	drawImage,
	type Sources,
	type WordBox,
	toFile,
} from "./render.js";
import type { SavedDesigns } from "./saved-designs.js";
import "./saved-designs.js";

const blankImage = ({
	platform,
	ratio,
}: Pick<DesignImage, "platform" | "ratio">): DesignImage => ({
	platform,
	ratio,
	background: { kind: "solid", color: "#ffffff" },
	layers: [],
});

const blank = (): Design => ({
	title: "",
	description: "",
	images: [blankImage({ platform: "x", ratio: "4:5" })],
});

const toRounded = (content: object) =>
	JSON.stringify(content, (_, value) =>
		typeof value === "number" ? Math.round(value * 1000) / 1000 : value,
	);

const stateOf = ({ id, brand, folder, ...content }: Design) =>
	toRounded({ ...content, brand, folder });

const paneIcons = {
	left: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 3v18",
	right:
		"M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM15 3v18",
};

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

const pasteStep = 40;

const imageIdsOf = (images: DesignImage[]) => [
	...new Set(
		images.flatMap(({ layers }) =>
			leavesOf(layers).flatMap((layer) => {
				if (layer.kind === "image") return [layer.imageId];
				if (layer.kind === "rive") return [layer.fileId];
				return [];
			}),
		),
	),
];

const startingGap = 24;

function without(layers: Layer[], ids: Set<string>): Layer[] {
	const within = (children: ChildItem[]): ChildItem[] =>
		children.flatMap((child): ChildItem[] => {
			if (ids.has(child.id)) return [];
			if (child.kind !== "group") return [child];
			child.children = within(child.children) as typeof child.children;
			return child.children.length ? [child] : [];
		});
	return layers.flatMap((layer): Layer[] => {
		if (ids.has(layer.id)) return [];
		if (layer.kind !== "group") return [layer];
		layer.children = within(layer.children);
		return layer.children.length ? [layer] : [];
	});
}

function grouped(layer: Layer, box: { width: number; height: number }) {
	const child: Record<string, unknown> = { ...layer };
	for (const key of ["x", "y", "lockCenterX", "lockCenterY", "growUp"])
		delete child[key];
	if (layer.kind === "image") {
		if (layer.fullHeight) child.height = box.height;
		delete child.fullWidth;
		delete child.fullHeight;
	}
	if (layer.kind !== "group") child.width = box.width;
	return child as ChildItem;
}

function grow({ layers }: DesignImage, by: number): void {
	for (const layer of layers)
		layer.y += layer.kind === "text" && layer.growUp ? by : by / 2;
}

class AdCreativeDesigner extends HTMLElement {
	#root = shadow(
		this,
		"ad-creative-designer.css",
		`<header>
			<button type="button" name="new">New</button>
			<button type="button" name="open">Open</button>
			<button type="button" name="save">Save</button>
			<button type="button" name="brands">Brands</button>
			<button type="button" name="toggle-left"></button>
		</header>
		<nav aria-label="Design and layers">
			<fieldset aria-label="Design">
				<label>Title <input name="title"></label>
				<label>Description <input name="description" placeholder="What this design is good for"></label>
				<label>Brand <select name="brand"></select></label>
				<label>Folder <input name="folder" list="folders" autocomplete="off"></label>
				<datalist id="folders"></datalist>
			</fieldset>
			<section>
				<input type="file" accept="${imageTypes}" hidden>
				<input type="file" name="rive" accept=".riv" hidden>
				<layer-list></layer-list>
			</section>
		</nav>
		<creative-board></creative-board>
		<add-menu popover></add-menu>
		<icon-picker></icon-picker>
		<brand-manager></brand-manager>
		<saved-designs></saved-designs>
		<output></output>
		<header><button type="button" name="toggle-right"></button></header>
		<aside aria-label="Settings">
			<layer-settings></layer-settings>
			<div role="group" aria-label="This creative">
				<button type="button" name="as-image">Image</button>
				<button type="button" name="as-video">Video</button>
			</div>
			<label data-plays hidden>Plays <input name="plays" type="number" min="1" step="1" value="1"></label>
			<label>Background <input type="color" name="background"></label>
			<color-palette></color-palette>
		</aside>`,
	);
	#board = find<CreativeBoard>(this.#root, "creative-board");
	#menu = find<AddMenu>(this.#root, "add-menu");
	#icons = find<IconPicker>(this.#root, "icon-picker");
	#manager = find<BrandManager>(this.#root, "brand-manager");
	#brands: Brand[] = [];
	#shownBrands: Brand[] | undefined;
	#shownBrand: Brand | undefined;
	#layers = find<LayerList>(this.#root, "layer-list");
	#settings = find<LayerSettings>(this.#root, "layer-settings");
	#palette = find<ColorPalette>(this.#root, "color-palette");
	#colors: PaletteColor[] = [];
	#saved = find<SavedDesigns>(this.#root, "saved-designs");
	#busy = 0;
	#opening = 0;
	#file = find<HTMLInputElement>(this.#root, "input[type=file]");
	#riveFile = find<HTMLInputElement>(this.#root, "input[name=rive]");
	#design = blank();
	#current = 0;
	#selection = new Set<string>();
	#sources: Sources = new Map();
	#spans = new Map<string, { fps: number; frames: number }>();
	#fonts = new InstalledFonts();
	#history = new History(() => stateOf(this.#design));
	#found: PaletteColor[] = [];
	#foundIn = "";
	#savedState = JSON.stringify(this.#design);

	constructor() {
		super();
		for (const name of ["title", "description"] as const)
			this.#on(name, "input", () => {
				this.#design[name] = this.#field(name).value;
			});
		this.#on("brand", "change", () => {
			const { value } = this.#field("brand");
			if (value) this.#design.brand = value;
			else delete this.#design.brand;
			this.#show();
		});
		this.#on("folder", "input", () => {
			const { value } = this.#field("folder");
			if (value.trim()) this.#design.folder = value;
			else delete this.#design.folder;
		});
		this.#on("folder", "change", () => {
			const folder = this.#field("folder").value.trim();
			if (folder) this.#design.folder = folder;
			else delete this.#design.folder;
			this.#show();
		});
		this.#on("brands", "click", () => this.#manager.open());
		this.#listen<Brand[]>(this.#manager, "change", (brands) => {
			this.#brands = brands;
			this.#show();
		});
		this.#listen<string>(this.#manager, "delete", (id) => this.#forget(id));
		this.#on("background", "input", () => {
			this.#image.background.color = this.#field("background").value;
			this.#show();
		});
		for (const [name, medium] of [
			["as-image", undefined],
			["as-video", "video"],
		] as const)
			find(this.#root, `[name="${name}"]`).addEventListener("click", () => {
				if (medium) this.#image.medium = medium;
				else delete this.#image.medium;
				this.#show();
			});
		this.#on("plays", "input", () => {
			const value = Math.round(Number(this.#field("plays").value));
			if (value >= 1) this.#image.plays = value;
			else delete this.#image.plays;
			this.#history.record();
		});

		for (const side of ["left", "right"] as const) this.#addToggle(side);
		this.#on("new", "click", () => {
			if (this.#mayDiscard()) this.#start(blank());
		});
		this.#on("open", "click", () => {
			this.#saved.open();
			this.#fromDialog(() => this.#list());
		});
		this.#on("save", "click", () => this.#attempt(() => this.#save()));
		this.#listen<{ index: number }>(this.#board, "copy", ({ index }) =>
			this.#attempt(() => this.#copy(this.#design.images[index]!)),
		);
		this.#listen<{ index: number }>(this.#board, "copy-creative", ({ index }) =>
			this.#attempt(() => this.#copyCreative(this.#design.images[index]!)),
		);
		this.#listen<{ index: number }>(this.#board, "download", ({ index }) =>
			this.#attempt(() => this.#download(this.#design.images[index]!)),
		);
		const adders: Record<Addable, () => void> = {
			text: () => this.#addText(),
			box: () => this.#addBox(),
			line: () => this.#addLine(),
			image: () => this.#file.click(),
			logo: () => this.#attempt(() => this.#addLogo()),
			icon: () => this.#icons.open(),
			rive: () => this.#riveFile.click(),
			linear: () =>
				this.#addGradient(
					gradientOf("linear", [
						{ color: "#0b6e4f", opacity: 1, position: 0 },
						{ color: "#102040", opacity: 1, position: 100 },
					]),
				),
			radial: () =>
				this.#addGradient(
					gradientOf("radial", [
						{ color: "#f4b342", opacity: 1, position: 0 },
						{ color: "#f4b342", opacity: 0, position: 100 },
					]),
				),
		};
		this.#listen<{ name: Addable }>(this.#menu, "add", ({ name }) =>
			adders[name](),
		);
		this.#listen<{ index: number; x: number; y: number }>(
			this.#board,
			"menu",
			({ index, x, y }) => {
				if (index !== this.#current) {
					this.#current = index;
					this.#select();
				}
				this.#menu.hasLogo = Boolean(this.#brand?.logo);
				this.#menu.open(x, y);
			},
		);
		this.#listen<IconRequest>(this.#icons, "pick", (picked) =>
			this.#attempt(() => this.#addIcon(picked)),
		);
		this.#file.addEventListener("change", () =>
			this.#attempt(async () => {
				const [file] = this.#file.files ?? [];
				this.#file.value = "";
				if (file) await this.#addImage(file);
			}),
		);
		this.#riveFile.addEventListener("change", () =>
			this.#attempt(async () => {
				const [file] = this.#riveFile.files ?? [];
				this.#riveFile.value = "";
				if (file) await this.#addRive(file);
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
		for (const element of [this.#board, this.#settings])
			this.#listen(element, "edit", () => this.#show());
		this.#listen<{
			start: number;
			end: number;
			box?: () => WordBox | undefined;
		}>(this.#board, "words", ({ start, end, box }) =>
			this.#settings.markWords(start, end, box),
		);
		this.#settings.sourceOf = ({ imageId }) => this.#sources.get(imageId) ?? "";
		this.#settings.loadFont = (name) => this.#fonts.ensure(name);
		this.#settings.heightOf = (layer) => this.#board.heightOf(layer);
		this.#settings.widthOf = (layer) => this.#board.boxOf(layer).width;
		this.#settings.isChild = (layer) =>
			Boolean(parentOf(this.#image.layers, layer.id));
		this.#listen(this.#settings, "group", () => this.#group());
		this.#listen(this.#settings, "ungroup", () => this.#ungroup());
		this.#settings.colorableOf = (layer) => this.#colorable(layer);
		this.#settings.playingOf = (layer) => this.#board.isRivePlaying(layer.id);
		this.#settings.artboardsOf = async ({ fileId }) => {
			const source = this.#sources.get(fileId);
			return source ? listRive(riveBytes(source)) : [];
		};
		this.#settings.spanOf = (layer) =>
			this.#spans.get(layer.id) ?? { fps: 0, frames: 0 };
		this.#listen<RiveLayer>(this.#settings, "playback", (layer) =>
			this.#attempt(() => this.#playOrPause(layer)),
		);
		this.#listen<RiveLayer>(this.#settings, "seek", (layer) =>
			this.#board.pauseRive(layer.id),
		);
		this.#listen<{ id: string; time: number }>(
			this.#board,
			"rive-time",
			({ id, time }) => {
				const layer = this.#layer(id);
				if (!layer || layer.kind !== "rive") return;
				layer.time = Math.round(time * 1000) / 1000;
				this.#show();
			},
		);
		this.#listen(this.#board, "rive-paused", () =>
			this.#settings.show(this.#selected()),
		);
		this.#listen(this.#board, "rive-kind", () =>
			this.#settings.show(this.#selected()),
		);
		this.#listen<{ id: string; fps: number; frames: number }>(
			this.#board,
			"rive-span",
			({ id, fps, frames }) => {
				this.#spans.set(id, { fps, frames });
				this.#settings.show(this.#selected());
			},
		);
		this.#listen<{ id: string; time: number }>(
			this.#board,
			"rive-clock",
			({ id, time }) => this.#settings.clock(id, time),
		);
		this.#listen<{ message: string }>(
			this.#board,
			"rive-error",
			({ message }) => this.#say(message),
		);
		this.#listen<TextLayer>(this.#settings, "grow-up", (layer) => {
			const height = this.#board.heightOf(layer);
			layer.y += layer.growUp ? -height : height;
			if (layer.growUp) delete layer.growUp;
			else layer.growUp = true;
			this.#show();
		});
		this.#listen(this.#settings, "choose-font", () =>
			this.#attempt(() => this.#listFonts()),
		);
		this.#listen<string>(this.#settings, "align", (edge) => this.#align(edge));
		this.#listen<{ id: string; by: number }>(
			this.#layers,
			"move",
			({ id, by }) => {
				const layers: Item[] =
					parentOf(this.#image.layers, id)?.children ?? this.#image.layers;
				const from = layers.findIndex((layer) => layer.id === id);
				layers.splice(from + by, 0, ...layers.splice(from, 1));
				this.#show();
			},
		);
		this.#listen<{ id: string }>(this.#layers, "toggle-hidden", ({ id }) => {
			const layer = this.#layer(id);
			if (!layer) return;
			if (layer.hidden) delete layer.hidden;
			else layer.hidden = true;
			this.#show();
		});
		this.#listen<{ id: string }>(this.#layers, "remove", ({ id }) =>
			this.#remove(new Set([id])),
		);
		this.#listen<{ id: string; title: string }>(
			this.#saved,
			"open",
			({ id, title }) =>
				this.#fromDialog(async () => {
					if (await this.#open(id, title)) this.#saved.close();
				}),
		);
		this.#listen<{ id: string; title: string }>(
			this.#saved,
			"duplicate",
			({ id, title }) =>
				this.#fromDialog(async () => {
					if (await this.#open(id, title, true)) this.#saved.close();
				}),
		);
		this.#listen<{ id: string; title: string }>(
			this.#saved,
			"delete",
			({ id, title }) => this.#fromDialog(() => this.#delete(id, title)),
		);
		this.#listen<{ index: number }>(this.#board, "add", ({ index }) => {
			const { images } = this.#design;
			images.splice(index, 0, blankImage(images[index - 1]!));
			this.#goTo(index);
		});
		this.#listen<{ index: number }>(this.#board, "duplicate", ({ index }) => {
			const { images } = this.#design;
			const copy = structuredClone(images[index]!);
			for (const layer of everyLayer(copy.layers))
				layer.id = crypto.randomUUID();
			images.splice(index + 1, 0, copy);
			this.#goTo(index + 1);
		});
		this.#listen<
			{ index: number } & Partial<Pick<DesignImage, "platform" | "ratio">>
		>(this.#board, "resize", ({ index, ...wanted }) =>
			this.#resize(this.#design.images[index]!, wanted),
		);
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
		this.#listen<PaletteColor[]>(this.#palette, "change", (colors) =>
			this.#attempt(async () =>
				this.#showPalette((await api.savePalette(colors)).colors),
			),
		);
		this.#listen<TypeStyle[]>(this.#settings, "type-styles", (styles) =>
			this.#attempt(async () =>
				this.#settings.showStyles((await api.saveTypeStyles(styles)).styles),
			),
		);
		this.#listen<PaletteColor[]>(this.#palette, "brand-change", (colors) =>
			this.#attempt(() => this.#saveBrand({ colors })),
		);
		this.#listen<TypeStyle[]>(this.#settings, "brand-styles", (typeStyles) =>
			this.#attempt(() => this.#saveBrand({ typeStyles })),
		);
		this.#listen<string>(this.#palette, "pick", (color) => this.#pick(color));
		window.addEventListener("copy", (event) => this.#copyLayers(event));
		window.addEventListener("paste", (event) => this.#paste(event));
		window.addEventListener("keydown", (event) => this.#press(event));
		window.addEventListener("beforeunload", (event) => {
			if (this.#isChanged()) event.preventDefault();
		});

		const linked = new URLSearchParams(location.search).get("design");
		this.#start(this.#design);
		if (linked)
			this.#attempt(async () => {
				await this.#open(linked, "design");
			});
		this.#attempt(() => this.#list());
		this.#attempt(() => this.#listBrands());
		this.#attempt(() => this.#listFonts());
		this.#attempt(async () =>
			this.#showPalette((await api.getPalette()).colors),
		);
		this.#attempt(async () =>
			this.#settings.showStyles((await api.getTypeStyles()).styles),
		);
	}

	get #brand() {
		return this.#brands.find(({ id }) => id === this.#design.brand);
	}

	async #listBrands(): Promise<void> {
		this.#brands = (await api.listBrands()).brands;
		this.#show();
	}

	async #saveBrand(change: Partial<Brand>): Promise<void> {
		const brand = this.#brand;
		if (!brand) return;
		const changed = { ...brand, ...change };
		this.#brands = this.#brands.map((item) =>
			item === brand ? changed : item,
		);
		this.#show();
		try {
			await api.saveBrand(changed);
		} catch (cause) {
			await this.#listBrands();
			throw cause;
		}
	}

	#forget(brandId: string): void {
		const saved = JSON.parse(this.#savedState || "null");
		if (saved?.brand === brandId) {
			delete saved.brand;
			this.#savedState = toRounded(saved);
		}
		if (this.#design.brand === brandId) delete this.#design.brand;
		this.#show();
		this.#attempt(() => this.#list());
	}

	#showBrand(): void {
		const select = this.#field<HTMLSelectElement>("brand");
		if (this.#shownBrands !== this.#brands) {
			this.#shownBrands = this.#brands;
			select.replaceChildren(
				new Option("None", ""),
				...this.#brands.map(({ id, name }) => new Option(name, id)),
			);
		}
		select.value = this.#design.brand ?? "";
		const brand = this.#brand;
		if (brand === this.#shownBrand) return;
		this.#shownBrand = brand;
		this.#palette.showBrand(brand);
		this.#settings.showBrand(brand);
	}

	get #image() {
		return this.#design.images[this.#current]!;
	}

	#field<Type extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(
		name: string,
	): Type {
		return find<Type>(this.#root, `[name="${name}"]`);
	}

	#addToggle(side: keyof typeof paneIcons): void {
		const toggle = find<HTMLButtonElement>(
			this.#root,
			`[name="toggle-${side}"]`,
		);
		const label = (isHidden: boolean) => {
			toggle.title = `${isHidden ? "Show" : "Hide"} the ${side} pane`;
			toggle.ariaLabel = toggle.title;
			toggle.ariaExpanded = String(!isHidden);
		};
		toggle.append(icon(paneIcons[side]));
		toggle.addEventListener("click", () =>
			label(this.toggleAttribute(`data-hide-${side}`)),
		);
		label(false);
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
		this.#busy++;
		this.ariaBusy = "true";
		try {
			await action();
		} catch (cause) {
			this.#say(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (!--this.#busy) this.ariaBusy = null;
		}
	}

	#fromDialog(action: () => Promise<void>): Promise<void> {
		return this.#attempt(async () => {
			try {
				await action();
			} catch (cause) {
				this.#saved.fail(
					cause instanceof Error ? cause.message : String(cause),
				);
				throw cause;
			}
		});
	}

	#isChanged(): boolean {
		return stateOf(this.#design) !== this.#savedState;
	}

	#mayDiscard(): boolean {
		return !this.#isChanged() || confirm("Discard your unsaved changes?");
	}

	#markSaved(): void {
		this.#savedState = stateOf(this.#design);
	}

	#showLink(): void {
		const { id } = this.#design;
		history.replaceState(null, "", id ? `?design=${id}` : location.pathname);
	}

	#start(design: Design): void {
		this.#design = design;
		this.#saved.mark(design.id);
		this.#showLink();
		this.#current = 0;
		this.#selection.clear();
		this.#say("");
		this.#show();
		this.#markSaved();
		this.#history.start();
	}

	#show(): void {
		const { title, description } = this.#design;
		for (const [name, value] of Object.entries({
			title,
			description,
			folder: this.#design.folder ?? "",
			background: this.#image.background.color,
		})) {
			const field = this.#field(name);
			if (field.value !== value) field.value = value;
		}
		const video = this.#image.medium === "video";
		for (const [name, pressed] of [
			["as-image", !video],
			["as-video", video],
		] as const) {
			const button = find(this.#root, `[name="${name}"]`);
			button.ariaPressed = String(pressed);
		}
		find(this.#root, "[data-plays]").hidden = !video;
		const plays = this.#field("plays");
		if (this.#root.activeElement !== plays) {
			const next = String(this.#image.plays ?? 1);
			if (plays.value !== next) plays.value = next;
		}
		this.#board.show({
			images: this.#design.images,
			current: this.#current,
			warning: warningFor(this.#design.images),
			sources: this.#sources,
			selection: this.#selection,
			heightOf: (image) => this.#heightOf(image),
		});
		this.#layers.show(this.#image.layers, this.#selection);
		this.#settings.show(this.#selected());
		this.#showBrand();
		this.#offerColors();
		this.#history.record();
		this.#attempt(() => this.#findColors());
		this.#attempt(() => this.#loadFonts());
		this.#attempt(async () => {
			if (await this.#loadIcons(this.#design.images)) this.#show();
		});
	}

	async #listFonts(): Promise<void> {
		this.#settings.showFonts(await this.#fonts.list());
		await this.#loadFonts();
	}

	async #loadFonts(): Promise<void> {
		if (await this.#fonts.load(this.#design.images)) this.#show();
	}

	async #findColors(): Promise<void> {
		const ids = leavesOf(this.#image.layers).flatMap((layer) =>
			layer.kind === "image" && this.#sources.has(layer.imageId)
				? [layer.imageId]
				: [],
		);
		const unique = [...new Set(ids)].sort();
		const key = unique.join();
		if (key === this.#foundIn) return;
		this.#foundIn = key;
		const colors = await findColors(unique.map((id) => this.#sources.get(id)!));
		if (key !== this.#foundIn) return;
		this.#found = colors.map((color) => ({ name: color, color }));
		this.#palette.showFound(colors);
		this.#offerColors();
	}

	#heightOf(image: DesignImage): number {
		return canvasHeight(sizeOf(image));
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
		if (this.#selection.size === 1 && this.#settings.pickForWords(color))
			return;
		const chosen = this.#selected().filter(
			(layer) =>
				layer.kind !== "image" &&
				layer.kind !== "rive" &&
				(layer.kind !== "icon" || this.#colorable(layer)),
		);
		for (const layer of chosen) {
			if (layer.kind === "text" || layer.kind === "icon") layer.color = color;
			else if (layer.kind === "line") {
				if (layer.fill.kind === "solid") layer.fill.color = color;
				else activeStop(layer.fill).color = color;
			} else if (layer.kind === "gradient")
				activeStop(layer.gradient).color = color;
			else if (layer.kind === "box") {
				if (layer.fill?.kind === "solid") layer.fill.color = color;
				else if (layer.fill) activeStop(layer.fill).color = color;
				else if (layer.stroke) layer.stroke.color = color;
				else layer.fill = { kind: "solid", color };
			}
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
		offerColors(root, [
			...(this.#brand?.colors ?? []),
			...this.#colors,
			...this.#found,
		]);
		for (const element of root.querySelectorAll("*"))
			if (
				element.shadowRoot &&
				element !== this.#palette &&
				element !== this.#board
			)
				this.#offerColors(element.shadowRoot);
	}

	#goTo(index: number): void {
		this.#current = index;
		this.#selection.clear();
		this.#show();
		this.#board.reveal(index);
	}

	#remove(ids: Set<string>): void {
		this.#image.layers = without(this.#image.layers, ids);
		this.#selection = new Set(
			[...this.#selection].filter((id) => !ids.has(id)),
		);
		this.#show();
	}

	#travel(direction: "undo" | "redo"): void {
		const wasTyping = this.#settings.isTyping();
		const state = this.#history.step(direction);
		if (!state) {
			this.#say(`Nothing to ${direction}`);
			return;
		}
		const before = this.#design.images;
		const { images, ...rest }: Design = JSON.parse(state);
		const known = before.map(toRounded);
		const free = new Set(before);
		const same = images.map((image) => {
			const index = known.indexOf(toRounded(image));
			const match = before[index];
			return match && free.delete(match) ? match : undefined;
		});
		let changed = -1;
		const restored = images.map((image, index) => {
			const match = same[index];
			if (match) return match;
			changed = changed < 0 ? index : changed;
			const reused = before[index];
			if (!reused || !free.delete(reused)) return image;
			for (const key of Object.keys(reused))
				delete reused[key as keyof DesignImage];
			return Object.assign(reused, image);
		});
		const shown = this.#image;
		delete this.#design.brand;
		delete this.#design.folder;
		if (!this.#brands.some(({ id }) => id === rest.brand)) delete rest.brand;
		Object.assign(this.#design, rest, { images: restored });
		const current = restored.indexOf(shown);
		const target =
			changed >= 0
				? changed
				: current >= 0
					? current
					: Math.min(this.#current, restored.length - 1);
		const moved = target !== this.#current;
		this.#current = target;
		const ids = new Set(everyLayer(this.#image.layers).map(({ id }) => id));
		this.#selection = new Set([...this.#selection].filter((id) => ids.has(id)));
		this.#say(direction === "undo" ? "Undone" : "Redone");
		this.#show();
		if (moved) this.#board.reveal(target);
		if (wasTyping) this.#settings.keepTyping();
	}

	#editingText(event: Event): boolean {
		const target = event.composedPath()[0];
		const element =
			target instanceof Element
				? target
				: target instanceof Node
					? target.parentElement
					: null;
		return Boolean(element?.closest("[contenteditable='true']"));
	}

	#isTyping(event: Event): boolean {
		const target = event.composedPath()[0];
		return (
			this.#editingText(event) ||
			target instanceof HTMLTextAreaElement ||
			(target instanceof HTMLInputElement &&
				!["range", "color"].includes(target.type))
		);
	}

	#press(event: KeyboardEvent): void {
		const key = event.key.toLowerCase();
		const isCommand = (event.metaKey || event.ctrlKey) && !event.altKey;
		if (
			this.#editingText(event) &&
			!(isCommand && (key === "z" || key === "y"))
		)
			return;
		if (isCommand) {
			const isRedo = key === "y" ? !event.metaKey : event.shiftKey;
			if (
				(key === "z" || (key === "y" && isRedo)) &&
				!event.composedPath().includes(this.#palette)
			) {
				event.preventDefault();
				this.#travel(isRedo ? "redo" : "undo");
			}
			return;
		}
		if (event.key !== "Delete" && event.key !== "Backspace") return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (this.#isTyping(event) || !this.#selection.size) return;
		event.preventDefault();
		const [layer, ...others] = this.#selected();
		if (!others.length && layer?.kind === "line") {
			const corner = pickedCorner(layer);
			if (corner !== undefined) {
				removeCorner(layer, corner);
				this.#show();
				return;
			}
		}
		const gradient = others.length ? undefined : gradientOn(layer);
		if (gradient) {
			const stop = pickedStop(gradient);
			if (stop) {
				if (gradient.stops.length <= fewestStops)
					this.#say("A gradient needs at least two colors");
				removeStop(gradient, stop);
				this.#show();
				return;
			}
		}
		this.#remove(this.#selection);
	}

	#filesOf(image: DesignImage): Record<string, ImageFile> {
		return Object.fromEntries(
			imageIdsOf([image]).map((id) => [
				id,
				toImageFile(this.#sources.get(id)!),
			]),
		);
	}

	#copyLayers(event: ClipboardEvent): void {
		const layers = this.#selected().map((layer) =>
			parentOf(this.#image.layers, layer.id) ? this.#freed(layer) : layer,
		);
		if (!event.clipboardData || !layers.length || this.#isTyping(event)) return;
		const copied: CopiedLayers = {
			layers,
			files: this.#filesOf({ ...this.#image, layers }),
		};
		event.clipboardData.setData(layersType, JSON.stringify(copied));
		event.preventDefault();
		this.#say(layers.length === 1 ? "Layer copied" : "Layers copied");
	}

	#pasteLayers({ layers, files }: CopiedLayers): void {
		for (const [id, file] of Object.entries(files))
			if (!this.#sources.has(id)) this.#sources.set(id, toSource(file));
		const existing = this.#image.layers;
		const isCovering = () =>
			layers.some(({ x, y }) =>
				existing.some((layer) => layer.x === x && layer.y === y),
			);
		while (isCovering())
			for (const layer of layers) {
				layer.x += pasteStep;
				layer.y += pasteStep;
			}
		for (const layer of everyLayer(layers)) layer.id = crypto.randomUUID();
		existing.push(...layers);
		this.#selection = new Set(layers.map(({ id }) => id));
		this.#show();
		this.#say(layers.length === 1 ? "Layer pasted" : "Layers pasted");
	}

	#paste(event: ClipboardEvent): void {
		if (this.#editingText(event)) return;
		const data = event.clipboardData;
		const { files = [], types = [] } = data ?? {};
		const layers = data?.getData(layersType);
		if (layers) {
			event.preventDefault();
			this.#attempt(async () => this.#pasteLayers(JSON.parse(layers)));
			return;
		}
		const text = data?.getData("text/plain") ?? "";
		const copied = fromText(text);
		if (copied) {
			event.preventDefault();
			this.#attempt(() => this.#pasteCreative(copied));
			return;
		}
		const list = [...files];
		const images = list.filter((file) => file.type.startsWith("image/"));
		const others = list.filter((file) => !file.type.startsWith("image/"));
		if (others.length) {
			event.preventDefault();
			this.#attempt(async () => {
				for (const file of others) {
					const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
					if (isRive(head)) await this.#addRive(file);
				}
				if (this.#isTyping(event) && types.includes("text/plain")) return;
				for (const file of images) await this.#addImage(file);
			});
			return;
		}
		if (images.length) {
			if (this.#isTyping(event) && types.includes("text/plain")) return;
			event.preventDefault();
			this.#attempt(async () => {
				for (const file of images) await this.#addImage(file);
			});
			return;
		}
		if (this.#isTyping(event)) return;
		const svg = svgFile(text);
		if (!svg) return;
		event.preventDefault();
		this.#attempt(() => this.#addImage(svg));
	}

	#layer(id: string): Layer | undefined {
		return (everyLayer(this.#image.layers) as Layer[]).find(
			(layer) => layer.id === id,
		);
	}

	#selected(): Layer[] {
		return (everyLayer(this.#image.layers) as Layer[]).filter((layer) =>
			this.#selection.has(layer.id),
		);
	}

	#freed(layer: Layer): Layer {
		const { x, y, width } = this.#board.boxOf(layer);
		return { ...layer, x, y, width } as Layer;
	}

	#group(): void {
		const { layers } = this.#image;
		const chosen = layers.filter((layer) => this.#selection.has(layer.id));
		if (chosen.length < 2) return;
		const placed = chosen
			.map((layer) => ({ layer, box: this.#board.boxOf(layer) }))
			.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
		const left = Math.min(...placed.map(({ box }) => box.x));
		const top = Math.min(...placed.map(({ box }) => box.y));
		const right = Math.max(...placed.map(({ box }) => box.x + box.width));
		const group: GroupLayer = {
			kind: "group",
			id: crypto.randomUUID(),
			x: left,
			y: top,
			width: Math.max(1, right - left),
			direction: "vertical",
			gap: startingGap,
			align: "start",
			children: placed.map(({ layer, box }) => grouped(layer, box)),
		};
		const at = layers.indexOf(chosen.at(-1)!) - chosen.length + 1;
		const rest = layers.filter((layer) => !chosen.includes(layer));
		rest.splice(at, 0, group);
		this.#image.layers = rest;
		this.#select(group.id);
	}

	#ungroup(): void {
		const { layers } = this.#image;
		const at = layers.findIndex((layer) => this.#selection.has(layer.id));
		const group = layers[at];
		if (group?.kind !== "group") return;
		const freed = (group.children as Layer[]).map((child) => {
			const layer = this.#freed(child);
			if (layer.kind === "group")
				layer.width = (child as GroupLayer).width ?? group.width;
			if (group.hidden) layer.hidden = true;
			return layer;
		});
		layers.splice(at, 1, ...freed);
		this.#selection = new Set(freed.map(({ id }) => id));
		this.#show();
	}

	#select(id?: string, add = false): void {
		for (const layer of everyLayer(this.#image.layers) as Layer[]) {
			const gradient = gradientOn(layer);
			if (gradient) pickStop(gradient);
			if (layer.kind === "line") pickCorner(layer);
		}
		if (id && add && this.#selection.has(id)) this.#selection.delete(id);
		else {
			const isAlone = [...this.#selection, id ?? ""].some((item) =>
				parentOf(this.#image.layers, item),
			);
			if (!add || isAlone) this.#selection.clear();
			if (id) this.#selection.add(id);
		}
		this.#show();
	}

	#resize(
		image: DesignImage,
		wanted: Partial<Pick<DesignImage, "platform" | "ratio">>,
	): void {
		const before = this.#heightOf(image);
		Object.assign(image, wanted);
		if (!platforms[image.platform].sizes[image.ratio]) image.ratio = "4:5";
		grow(image, this.#heightOf(image) - before);
		this.#show();
	}

	#add(layer: Layer): void {
		this.#image.layers.push(layer);
		this.#select(layer.id);
		this.#align("Both");
	}

	#addGradient(gradient: Gradient): void {
		this.#add({
			kind: "gradient",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: canvasWidth / 2,
			height: canvasWidth / 2,
			gradient,
		});
	}

	#addBox(): void {
		this.#add({
			kind: "box",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: canvasWidth / 2,
			height: canvasWidth / 3,
			rotation: 0,
			fill: { kind: "solid", color: "#1d2b36" },
		});
	}

	#addLine(): void {
		const y = this.#heightOf(this.#image) * 0.45;
		const layer: LineLayer = {
			kind: "line",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: 1,
			height: 1,
			ax: 0,
			ay: 0,
			bx: 0,
			by: 0,
			cx: 0,
			cy: 0,
			thickness: 56,
			roughness: 0.4,
			brush: "marker",
			seed: newSeed(),
			fill: { kind: "solid", color: "#1d2b36" },
		};
		placeLine(
			layer,
			{ x: 120, y },
			{ x: canvasWidth - 120, y },
			{ x: canvasWidth / 2, y: y - 36 },
		);
		this.#add(layer);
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

	async #playOrPause(layer: RiveLayer): Promise<void> {
		if (this.#board.isRivePlaying(layer.id)) {
			const time = this.#board.pauseRive(layer.id);
			if (time === undefined) return;
			layer.time = Math.round(time * 1000) / 1000;
			this.#show();
			return;
		}
		await this.#board.playRive(layer);
		this.#settings.show(this.#selected());
	}

	async #addRive(file: File): Promise<void> {
		const bytes = new Uint8Array(await file.arrayBuffer());
		if (!isRive(bytes)) throw new Error("Use a Rive file");
		const described = await describeRive(bytes).catch(() => {
			throw new Error(`${file.name} could not be read`);
		});
		const hash = await crypto.subtle.digest("SHA-256", bytes);
		const fileId = [...new Uint8Array(hash)]
			.map((byte) => byte.toString(16).padStart(2, "0"))
			.join("");
		this.#sources.set(
			fileId,
			await readAsDataUrl(new Blob([bytes], { type: "application/rive" })),
		);
		const shape = described.width / described.height || 1;
		const room = this.#heightOf(this.#image);
		let width = Math.min(canvasWidth, room * shape);
		let height = width / shape;
		if (height > room) {
			height = room;
			width = height * shape;
		}
		this.#add({
			kind: "rive",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: Math.max(1, width),
			height: Math.max(1, height),
			rotation: 0,
			fileId,
			artboard: described.artboard,
			animation: described.animation,
			repeat: false,
			time: 0,
		});
	}

	async #addIcon(picked: IconRequest): Promise<void> {
		const key = iconKey(picked);
		let markup = this.#sources.get(key);
		if (!markup) {
			markup = (await api.getIcon(picked)).svg;
			this.#sources.set(key, markup);
		}
		const color = usesColor(markup) ? "#1d2b36" : undefined;
		const picture = new Image();
		picture.src = iconUrl(markup, color);
		await picture.decode().catch(() => {
			throw new Error(`${picked.name} could not be drawn`);
		});
		const shape = picture.naturalWidth / picture.naturalHeight || 1;
		const size = canvasWidth / 4;
		this.#add({
			kind: "icon",
			id: crypto.randomUUID(),
			x: 0,
			y: 0,
			width: Math.min(size, size * shape),
			rotation: 0,
			...picked,
			...(color ? { color } : {}),
		});
	}

	#colorable(layer: IconLayer): boolean {
		return usesColor(this.#sources.get(iconKey(layer)) ?? "");
	}

	async #loadIcons(images: DesignImage[]): Promise<boolean> {
		let loaded = false;
		for (const { layers } of images)
			for (const layer of leavesOf(layers)) {
				if (layer.kind !== "icon" || this.#sources.has(iconKey(layer)))
					continue;
				const { source, name, variant } = layer;
				const { svg } = await api.getIcon({ source, name, variant });
				this.#sources.set(iconKey(layer), svg);
				loaded = true;
			}
		return loaded;
	}

	async #addImage(file: File): Promise<void> {
		const source = await readImageSource(file);
		const hash = await crypto.subtle.digest(
			"SHA-256",
			await file.arrayBuffer(),
		);
		const imageId = [...new Uint8Array(hash)]
			.map((byte) => byte.toString(16).padStart(2, "0"))
			.join("");
		this.#sources.set(imageId, source);
		await this.#placeImage(imageId);
	}

	async #addLogo(): Promise<void> {
		const logo = this.#brand?.logo;
		if (!logo) return;
		if (!this.#sources.has(logo))
			this.#sources.set(logo, toSource(await api.getImage(logo)));
		await this.#placeImage(logo);
	}

	async #placeImage(imageId: string): Promise<void> {
		const picture = new Image();
		picture.src = this.#sources.get(imageId)!;
		await picture.decode();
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
		const centerX = (canvasWidth - left - right) / 2;
		const centerY = (height - top - bottom) / 2;
		const shifts: Record<string, [x: number, y: number]> = {
			Left: [-left, 0],
			Both: [centerX, centerY],
			Right: [canvasWidth - right, 0],
			Top: [0, -top],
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
		const { designs } = await api.listDesigns();
		this.#saved.show(designs);
		const folders = designs.flatMap(({ folder }) => folder ?? []);
		find(this.#root, "datalist#folders").replaceChildren(
			...[...new Set(folders)].sort().map((folder) => new Option(folder)),
		);
	}

	async #save(): Promise<void> {
		const design = this.#design;
		if (!design.title.trim()) {
			this.#field("title").focus();
			throw new Error("Add a title before saving");
		}
		const content = structuredClone(design);
		await this.#upload(content.images);
		design.id = (await api.saveDesign(content)).id;
		this.#saved.mark(design.id);
		this.#showLink();
		if (this.#design === design) this.#savedState = stateOf(content);
		this.#say("Saved");
		await this.#list();
	}

	async #open(
		savedId: string,
		title: string,
		asCopy = false,
	): Promise<boolean> {
		if (!this.#mayDiscard()) return false;
		const opening = ++this.#opening;
		this.#saved.mark(this.#design.id, savedId);
		this.#say(`Opening ${title}…`);
		let found: Awaited<ReturnType<typeof api.getDesign>>;
		try {
			found = await api.getDesign(savedId);
			if (found.brand && !this.#brands.some(({ id }) => id === found.brand))
				await this.#listBrands();
			await this.#load(found.images);
		} catch (cause) {
			if (opening === this.#opening) this.#saved.mark(this.#design.id);
			throw cause;
		}
		if (opening !== this.#opening) return false;
		const { id, ...design } = found;
		if (asCopy) {
			this.#start({ ...design, title: `${design.title} copy` });
			this.#say(`Opened a copy of ${design.title}`);
		} else {
			this.#start({ ...design, id });
			this.#say(`Opened ${design.title}`);
		}
		return true;
	}

	async #delete(id: string, title: string): Promise<void> {
		if (!confirm(`Delete "${title}"? This cannot be undone.`)) return;
		await api.deleteDesign(id);
		if (this.#design.id === id) {
			this.#design.id = undefined;
			this.#saved.mark(undefined);
			this.#showLink();
			this.#savedState = "";
		}
		this.#say(`Deleted ${title}`);
		await this.#list();
	}

	#draw(image: DesignImage): Promise<HTMLCanvasElement> {
		return drawImage(
			image,
			sizeOf(image),
			this.#sources,
			this.#board.riveStills(image),
		);
	}

	async #upload(images: DesignImage[]): Promise<void> {
		for (const id of imageIdsOf(images))
			await api.uploadImage(toImageFile(this.#sources.get(id)!));
	}

	async #load(images: DesignImage[]): Promise<void> {
		await this.#loadIcons(images);
		await Promise.all(
			[...new Set(imageIdsOf(images))]
				.filter((id) => !this.#sources.has(id))
				.map(async (id) =>
					this.#sources.set(id, toSource(await api.getImage(id))),
				),
		);
	}

	async #copyCreative(image: DesignImage): Promise<void> {
		const files = this.#filesOf(image);
		await navigator.clipboard.writeText(toText(image, files));
		this.#say("Creative copied. Open any design and press ⌘V to paste it.");
	}

	async #pasteCreative({
		image,
		files,
	}: NonNullable<ReturnType<typeof fromText>>): Promise<void> {
		const design = this.#design;
		if (design.images.length >= maxCreatives)
			throw new Error(`A design holds at most ${maxCreatives} creatives`);
		for (const [id, file] of Object.entries(files ?? {}))
			if (!this.#sources.has(id)) this.#sources.set(id, toSource(file));
		await this.#load([image]);
		if (this.#design !== design) return;
		design.images.splice(this.#current + 1, 0, image);
		this.#goTo(this.#current + 1);
		this.#say("Creative pasted");
	}

	async #copy(image: DesignImage): Promise<void> {
		this.#say("Copying…");
		const { width, height } = sizeOf(image);
		const { label, maxBytes } = platforms[image.platform];
		const png = this.#draw(image).then((canvas) => toFile(canvas, "image/png"));
		await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
		const { size } = await png;
		this.#say(
			size > maxBytes
				? `Copied, but at ${megabytes(size)} it may be over ${label}'s ${megabytes(maxBytes)} limit. Download makes a smaller JPEG.`
				: `Copied ${width} × ${height}, ${megabytes(size)}`,
		);
	}

	async #download(image: DesignImage): Promise<void> {
		if (image.medium === "video") {
			await this.#downloadVideo(image);
			return;
		}
		this.#say("Preparing…");
		const { title, images } = this.#design;
		const { platform, ratio } = image;
		const { width, height } = sizeOf(image);
		const position = images.length > 1 ? ` ${images.indexOf(image) + 1}` : "";
		const canvas = await this.#draw(image);
		let file = await toFile(canvas, "image/png");
		if (file.size > platforms[platform].maxBytes)
			file = await toFile(canvas, "image/jpeg");
		const link = document.createElement("a");
		const extension = file.type === "image/png" ? "png" : "jpg";
		link.href = URL.createObjectURL(file);
		link.download = `${title.trim() || "Untitled"}${position} ${platform} ${ratio.replace(":", "x")}.${extension}`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		this.#say(
			`Downloaded ${width} × ${height} ${extension.toUpperCase()}, ${megabytes(file.size)}`,
		);
	}

	async #downloadVideo(image: DesignImage): Promise<void> {
		this.#say("Preparing…");
		const { title, images } = this.#design;
		const position = images.length > 1 ? ` ${images.indexOf(image) + 1}` : "";
		const { blob, width, height, seconds } = await recordVideo(
			image,
			this.#heightOf(image),
			this.#sources,
		);
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = `${title.trim() || "Untitled"}${position} ${image.platform} ${image.ratio.replace(":", "x")}.mp4`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		this.#say(
			`Downloaded ${width} × ${height} MP4, ${seconds.toFixed(1)}s, ${megabytes(blob.size)}`,
		);
	}
}

customElements.define("ad-creative-designer", AdCreativeDesigner);
