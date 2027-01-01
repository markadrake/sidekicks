import type {
	Artboard,
	File,
	LinearAnimation,
	LinearAnimationInstance,
	Renderer,
	RiveCanvas,
	StateMachineInstance,
	TextValueRun,
	ViewModel,
	ViewModelInstance,
} from "@rive-app/webgl2-advanced";
import type { RiveArtboard, RiveLayer, RiveValue } from "./api.js";

export type RiveKind = "linear" | "stateMachine";

export type RiveFrame = {
	fileId: string;
	bytes: Uint8Array;
	artboard: string;
	animation: string;
	time: number;
	canvas: HTMLCanvasElement;
	width: number;
	height: number;
	fit?: RiveLayer["fit"];
	alignment?: RiveLayer["alignment"];
	values?: RiveLayer["values"];
	layer?: string;
	repeat?: boolean;
};

export function frameOf(layer: RiveLayer) {
	const { fileId, artboard, animation, width, height } = layer;
	return {
		layer: layer.id,
		fileId,
		artboard,
		animation,
		width,
		height,
		fit: layer.fit,
		alignment: layer.alignment,
		values: layer.values,
	};
}

export type RiveFrameInfo = {
	duration: number;
	kind: RiveKind;
	speed: number;
	fps: number;
	frames: number;
	time: number;
	ended: boolean;
};

export function riveBytes(source: string): Uint8Array {
	const data = source.slice(source.indexOf(",") + 1);
	const binary = atob(data);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++)
		bytes[index] = binary.charCodeAt(index);
	return bytes;
}

export function playbackFrame(time: number, fps: number): number {
	if (!(fps > 0)) return 0;
	return Math.max(0, Math.round(time * fps));
}

export function frameTime(frame: number, fps: number): number {
	if (!(fps > 0)) return 0;
	return Math.max(0, frame) / fps;
}

const player = "/vendor/rive/webgl2_advanced.mjs";
const wasm = "/vendor/rive/rive.wasm";

let chain: Promise<unknown> = Promise.resolve();
let starting: Promise<RiveCanvas> | undefined;

const files = new Map<string, { file: Promise<File>; users: number }>();
const scenes = new Map<HTMLCanvasElement, Scene>();

type Scene = {
	file: File;
	fileId: string;
	artboardName: string;
	animationName: string;
	artboard: Artboard;
	linear: LinearAnimationInstance | null;
	machine: StateMachineInstance | null;
	renderer: Renderer;
	width: number;
	height: number;
	duration: number;
	speed: number;
	fps: number;
	start: number;
	direction: 1 | -1;
	kind: RiveKind;
	applied: number;
	values: RiveValue[];
	signature: string;
	instance: ViewModelInstance | null;
};

function enqueue<Result>(work: () => Promise<Result>): Promise<Result> {
	const run = chain.then(work, work);
	chain = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

const canvasContext = HTMLCanvasElement.prototype.getContext;
let patched = false;

function keepDrawnBuffer(): void {
	if (patched) return;
	patched = true;
	HTMLCanvasElement.prototype.getContext = function (
		this: HTMLCanvasElement,
		type: string,
		attributes?: CanvasRenderingContext2DSettings,
	) {
		if (type === "webgl2" || type === "webgl")
			return canvasContext.call(this, type, {
				...attributes,
				preserveDrawingBuffer: true,
			});
		return canvasContext.call(this, type, attributes);
	} as typeof HTMLCanvasElement.prototype.getContext;
}

async function runtime(): Promise<RiveCanvas> {
	starting ??= (async () => {
		keepDrawnBuffer();
		const response = await fetch(wasm);
		if (!response.ok) throw new Error("The Rive player could not be loaded");
		const binary = await response.arrayBuffer();
		const mod = (await import(player)) as {
			default: (options?: { wasmBinary?: ArrayBuffer }) => Promise<RiveCanvas>;
		};
		const rive = await mod.default({ wasmBinary: binary });
		rive.configureScriptFetch?.(null);
		return rive;
	})();
	return starting;
}

export function isRive(bytes: Uint8Array): boolean {
	return (
		bytes.length >= 4 &&
		bytes[0] === 82 &&
		bytes[1] === 73 &&
		bytes[2] === 86 &&
		bytes[3] === 69
	);
}

async function retain(id: string, bytes: Uint8Array): Promise<File> {
	let entry = files.get(id);
	if (!entry) {
		const copy = new Uint8Array(bytes);
		entry = {
			users: 0,
			file: runtime().then((rive) => rive.load(copy, undefined, false)),
		};
		files.set(id, entry);
	}
	entry.users += 1;
	try {
		return await entry.file;
	} catch (error) {
		releaseFile(id);
		throw error;
	}
}

function releaseFile(id: string): void {
	const entry = files.get(id);
	if (!entry) return;
	entry.users -= 1;
	if (entry.users > 0) return;
	files.delete(id);
	void entry.file.then((file) => file.unref()).catch(() => undefined);
}

const signatureOf = (values: RiveValue[] = []): string =>
	JSON.stringify(values.map((value) => ({ ...value, placeholder: undefined })));

const propertyKinds = {
	string: "text",
	number: "number",
	boolean: "boolean",
	color: "color",
} as const;

type PropertyKind = (typeof propertyKinds)[keyof typeof propertyKinds];

type Listed = RiveArtboard["properties"][number];

function viewModelOf(file: File, artboard: Artboard): ViewModel | undefined {
	return file.viewModelCount() > 0
		? (file.defaultArtboardViewModel(artboard) ?? undefined)
		: undefined;
}

function propertiesOf(viewModel: ViewModel) {
	return viewModel.getProperties().flatMap(({ name, type }) => {
		const kind = (propertyKinds as Partial<Record<string, PropertyKind>>)[type];
		return kind ? [{ name, type: kind }] : [];
	});
}

const startingInstance = (viewModel: ViewModel): ViewModelInstance =>
	viewModel.defaultInstance() ?? viewModel.instance();

function textRunOf(artboard: Artboard, name: string): TextValueRun | undefined {
	return artboard.textRun(name) ?? undefined;
}

function instanceFor(
	file: File,
	artboard: Artboard,
	input: RiveFrame,
): ViewModelInstance | null {
	const viewModel = viewModelOf(file, artboard);
	const properties = viewModel ? propertiesOf(viewModel) : [];
	let isNeeded = false;
	for (const value of input.values ?? []) {
		let missing = "";
		if ("textRun" in value) {
			if (!textRunOf(artboard, value.textRun))
				missing = `text run "${value.textRun}"`;
		} else {
			isNeeded = true;
			const kind = Object.values(propertyKinds).find((key) => key in value);
			if (
				!properties.some(
					({ name, type }) => name === value.property && type === kind,
				)
			)
				missing = `${kind} property "${value.property}"`;
		}
		if (missing)
			throw new Error(
				`Rive layer "${input.layer}": the ${missing} on artboard "${input.artboard}" is not in the file`,
			);
	}
	return isNeeded && viewModel ? startingInstance(viewModel) : null;
}

function setValues(scene: Scene): void {
	const { artboard, instance } = scene;
	for (const value of scene.values) {
		if ("textRun" in value) {
			const run = textRunOf(artboard, value.textRun);
			if (run) run.text = value.text;
		} else if (!instance) continue;
		else if ("text" in value)
			instance.string(value.property).value = value.text;
		else if ("number" in value)
			instance.number(value.property).value = value.number;
		else if ("boolean" in value)
			instance.boolean(value.property).value = value.boolean;
		else {
			const rgb = Number.parseInt(value.color.slice(1), 16);
			instance
				.color(value.property)
				.rgb((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
		}
	}
}

function putValues(scene: Scene): void {
	const { artboard, machine, instance } = scene;
	setValues(scene);
	if (!instance) return;
	artboard.bindViewModelInstance(instance);
	machine?.bindViewModelInstance(instance);
}

function drop(scene: Scene): void {
	scene.renderer.bindContext?.();
	scene.linear?.delete();
	scene.machine?.delete();
	scene.artboard.delete();
	scene.instance?.unref();
	scene.renderer.delete();
	releaseFile(scene.fileId);
}

type LinearTiming = {
	duration: number;
	speed: number;
	start: number;
	direction: 1 | -1;
};

export function linearTiming(animation: LinearAnimation): LinearTiming {
	const source = animation as LinearAnimation & {
		duration: number;
		fps: number;
		workStart: number;
		workEnd: number;
		enableWorkArea: boolean;
		speed: number;
	};
	const rate = Number.isFinite(source.speed) ? source.speed : 1;
	const speed = rate === 0 ? 1 : Math.abs(rate);
	const direction: 1 | -1 = rate < 0 ? -1 : 1;
	if (!(source.fps > 0)) return { duration: 0, speed, start: 0, direction };
	const startFrame = source.enableWorkArea ? source.workStart : 0;
	const endFrame = source.enableWorkArea ? source.workEnd : source.duration;
	const start = startFrame / source.fps;
	const end = endFrame / source.fps;
	return {
		duration: Math.abs(end - start),
		speed,
		start: direction < 0 ? end : start,
		direction,
	};
}

function fpsOf(artboard: Artboard): number {
	if (artboard.animationCount() > 0) {
		const fps = (
			artboard.animationByIndex(0) as LinearAnimation & { fps: number }
		).fps;
		if (fps > 0) return fps;
	}
	return 60;
}

function replaceMachine(rive: RiveCanvas, scene: Scene): void {
	scene.machine?.delete();
	scene.machine = new rive.StateMachineInstance(
		scene.artboard.stateMachineByName(scene.animationName),
		scene.artboard,
	);
	scene.applied = 0;
	putValues(scene);
	scene.machine.advance(0);
	scene.artboard.advance(0);
}

function linearOf(
	rive: RiveCanvas,
	artboard: Artboard,
	name: string,
): LinearAnimationInstance | null {
	for (let index = 0; index < artboard.animationCount(); index++) {
		const animation = artboard.animationByIndex(index);
		if (animation.name === name)
			return new rive.LinearAnimationInstance(animation, artboard);
	}
	return null;
}

function rewind(rive: RiveCanvas, scene: Scene): void {
	const artboard = scene.file.artboardByName(scene.artboardName);
	const linear = linearOf(rive, artboard, scene.animationName);
	if (!linear) {
		artboard.delete();
		return;
	}
	scene.linear?.delete();
	scene.artboard.delete();
	scene.artboard = artboard;
	scene.linear = linear;
	scene.applied = 0;
	putValues(scene);
}

function seek(
	rive: RiveCanvas,
	scene: Scene,
	time: number,
	repeat: boolean,
): { time: number; ended: boolean } {
	if (scene.linear) {
		const end = scene.duration;
		const next = end > 0 ? Math.min(Math.max(time, 0), end) : Math.max(time, 0);
		if (next < scene.applied - 0.0005) rewind(rive, scene);
		const pace = scene.fps > 0 ? 1 / scene.fps : 1 / 60;
		let count = 0;
		while (next - scene.applied > 0.0005 && count < 20000) {
			const slice = Math.min(pace, next - scene.applied);
			scene.applied += slice;
			scene.linear.time = scene.start + scene.applied * scene.direction;
			scene.linear.apply(1);
			scene.artboard.advance(slice);
			count += 1;
		}
		scene.linear.time = scene.start + next * scene.direction;
		scene.linear.apply(1);
		scene.artboard.advance(0);
		scene.applied = next;
		return { time: next, ended: false };
	}
	if (!scene.machine) return { time, ended: false };
	if (time < scene.applied - 0.0005) replaceMachine(rive, scene);
	const step = scene.fps > 0 ? 1 / scene.fps : 1 / 60;
	let steps = 0;
	while (time - scene.applied > 0.0005 && steps < 20000) {
		const slice = Math.min(step, time - scene.applied);
		const more = scene.machine.advance(slice);
		scene.artboard.advance(slice);
		scene.applied += slice;
		steps += 1;
		if (!more) {
			if (!(scene.duration > 0)) scene.duration = scene.applied;
			if (repeat) {
				replaceMachine(rive, scene);
				return { time: 0, ended: false };
			}
			return { time: scene.applied, ended: true };
		}
	}
	return { time: scene.applied, ended: false };
}

function paint(rive: RiveCanvas, scene: Scene, input: RiveFrame): void {
	const renderer = scene.renderer;
	if (typeof renderer.beginFrame === "function") renderer.beginFrame(true);
	renderer.save();
	renderer.align(
		rive.Fit[input.fit ?? "contain"],
		rive.Alignment[input.alignment ?? "center"],
		{ minX: 0, minY: 0, maxX: scene.width, maxY: scene.height },
		scene.artboard.bounds,
	);
	scene.artboard.draw(renderer);
	renderer.restore();
	renderer.flush();
	rive.resolveAnimationFrame();
}

async function createScene(
	rive: RiveCanvas,
	input: RiveFrame,
	width: number,
	height: number,
): Promise<Scene> {
	const file = await retain(input.fileId, input.bytes);
	input.canvas.width = width;
	input.canvas.height = height;
	let artboard: Artboard | undefined;
	let linear: LinearAnimationInstance | null = null;
	let machine: StateMachineInstance | null = null;
	let instance: ViewModelInstance | null = null;
	let timing: LinearTiming = {
		duration: 0,
		speed: 1,
		start: 0,
		direction: 1,
	};
	let fps = 0;
	try {
		artboard = file.artboardByName(input.artboard);
		if (!artboard?.name) throw new Error("The artboard is not in the file");
		for (let index = 0; index < artboard.animationCount(); index++) {
			const animation = artboard.animationByIndex(index);
			if (animation.name !== input.animation) continue;
			linear = new rive.LinearAnimationInstance(animation, artboard);
			timing = linearTiming(animation);
			fps = (animation as LinearAnimation & { fps: number }).fps;
			break;
		}
		if (!linear) {
			for (let index = 0; index < artboard.stateMachineCount(); index++) {
				const machineDef = artboard.stateMachineByIndex(index);
				if (machineDef.name !== input.animation) continue;
				machine = new rive.StateMachineInstance(machineDef, artboard);
				break;
			}
		}
		if (!linear && !machine)
			throw new Error("The animation is not in the file");
		instance = instanceFor(file, artboard, input);
		const renderer = rive.makeRenderer(input.canvas, true);
		const scene: Scene = {
			file,
			fileId: input.fileId,
			artboardName: input.artboard,
			animationName: input.animation,
			artboard,
			linear,
			machine,
			renderer,
			width,
			height,
			duration: timing.duration,
			speed: timing.speed,
			fps: linear ? fps : fpsOf(artboard),
			start: timing.start,
			direction: timing.direction,
			kind: linear ? "linear" : "stateMachine",
			applied: 0,
			values: input.values ?? [],
			signature: signatureOf(input.values),
			instance,
		};
		putValues(scene);
		if (machine) {
			machine.advance(0);
			artboard.advance(0);
		}
		return scene;
	} catch (error) {
		linear?.delete();
		machine?.delete();
		artboard?.delete();
		instance?.unref();
		releaseFile(input.fileId);
		throw error;
	}
}

async function draw(input: RiveFrame): Promise<RiveFrameInfo> {
	const rive = await runtime();
	const width = Math.max(1, Math.round(input.width));
	const height = Math.max(1, Math.round(input.height));
	let scene = scenes.get(input.canvas);
	const same =
		scene &&
		scene.fileId === input.fileId &&
		scene.artboardName === input.artboard &&
		scene.animationName === input.animation &&
		scene.signature === signatureOf(input.values);
	if (!scene || !same) {
		if (scene) {
			scenes.delete(input.canvas);
			drop(scene);
		}
		scene = await createScene(rive, input, width, height);
		scenes.set(input.canvas, scene);
	} else if (scene.width !== width || scene.height !== height) {
		input.canvas.width = width;
		input.canvas.height = height;
		scene.renderer.bindContext?.();
		scene.renderer.delete();
		scene.renderer = rive.makeRenderer(input.canvas, true);
		scene.width = width;
		scene.height = height;
	}
	const placed = seek(rive, scene, input.time, input.repeat ?? false);
	if (scene.values.length) {
		setValues(scene);
		scene.artboard.advance(0);
	}
	paint(rive, scene, input);
	const frames =
		scene.fps > 0 && scene.duration > 0
			? Math.round(scene.duration * scene.fps)
			: 0;
	return {
		duration: scene.duration,
		kind: scene.kind,
		speed: scene.speed,
		fps: scene.fps,
		frames,
		time: placed.time,
		ended: placed.ended,
	};
}

export function drawRiveFrame(input: RiveFrame): Promise<RiveFrameInfo> {
	return enqueue(() => draw(input));
}

export function releaseRiveCanvas(canvas: HTMLCanvasElement): Promise<void> {
	return enqueue(async () => {
		const scene = scenes.get(canvas);
		if (!scene) return;
		scenes.delete(canvas);
		drop(scene);
	});
}

function textRunsOf(artboard: Artboard): RiveArtboard["textRuns"] {
	const runs = artboard as Artboard & {
		textValueRunCount(): number;
		textValueRunByIndex(index: number): TextValueRun;
	};
	const found = new Map<string, string>();
	for (let index = 0; index < runs.textValueRunCount(); index++) {
		const { name, text } = runs.textValueRunByIndex(index);
		if (name && !found.has(name)) found.set(name, text);
	}
	return [...found].map(([name, text]) => ({ name, text }));
}

function currentOf(
	instance: ViewModelInstance,
	{ name, type }: Pick<Listed, "name" | "type">,
): Listed {
	const property: Listed = { name, type };
	if (type === "text") property.text = instance.string(name)?.value;
	else if (type === "boolean") property.boolean = instance.boolean(name)?.value;
	else if (type === "number") {
		const number = instance.number(name)?.value;
		if (Number.isFinite(number)) property.number = number;
	} else {
		const argb = instance.color(name)?.value;
		if (argb !== undefined)
			property.color = `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`;
	}
	return property;
}

function viewPropertiesOf(
	file: File,
	artboard: Artboard,
): RiveArtboard["properties"] {
	const viewModel = viewModelOf(file, artboard);
	if (!viewModel) return [];
	const instance = startingInstance(viewModel);
	try {
		return propertiesOf(viewModel).map((property) =>
			currentOf(instance, property),
		);
	} finally {
		instance.unref();
	}
}

function artboardOf(file: File, artboard: Artboard): RiveArtboard {
	const animations: RiveArtboard["animations"] = [];
	const names = new Set<string>();
	for (let index = 0; index < artboard.animationCount(); index++) {
		const animation = artboard.animationByIndex(index) as LinearAnimation & {
			fps: number;
		};
		if (names.has(animation.name)) continue;
		names.add(animation.name);
		animations.push({
			name: animation.name,
			kind: "linear",
			seconds: linearTiming(animation).duration,
			fps: animation.fps,
		});
	}
	for (let index = 0; index < artboard.stateMachineCount(); index++) {
		const { name } = artboard.stateMachineByIndex(index);
		if (names.has(name)) continue;
		names.add(name);
		animations.push({ name, kind: "stateMachine" });
	}
	const { bounds } = artboard;
	return {
		name: artboard.name,
		width: bounds.maxX - bounds.minX,
		height: bounds.maxY - bounds.minY,
		animations,
		textRuns: textRunsOf(artboard),
		properties: viewPropertiesOf(file, artboard),
	};
}

export function listRive(bytes: Uint8Array): Promise<RiveArtboard[]> {
	return enqueue(async () => {
		const rive = await runtime();
		const file = await rive.load(new Uint8Array(bytes), undefined, false);
		try {
			return Array.from({ length: file.artboardCount() }, (_, index) => {
				const artboard = file.artboardByIndex(index);
				try {
					return artboardOf(file, artboard);
				} finally {
					artboard.delete();
				}
			});
		} finally {
			file.unref();
		}
	});
}

export async function describeRive(bytes: Uint8Array): Promise<{
	artboard: string;
	animation: string;
	kind: RiveKind;
	width: number;
	height: number;
}> {
	const [first] = await listRive(bytes);
	if (!first?.name) throw new Error("The artboard is not in the file");
	const [animation] = first.animations;
	if (!animation?.name) throw new Error("The animation is not in the file");
	return {
		artboard: first.name,
		animation: animation.name,
		kind: animation.kind,
		width: Math.max(1, first.width),
		height: Math.max(1, first.height),
	};
}
