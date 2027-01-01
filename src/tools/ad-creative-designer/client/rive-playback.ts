import type { RiveLayer } from "./api.js";
import type { Sources } from "./render.js";
import {
	drawRiveFrame,
	releaseRiveCanvas,
	riveBytes,
	type RiveKind,
} from "./rive-draw.js";

type Live = Pick<RiveLayer, "fit" | "alignment" | "values"> & {
	id: string;
	canvas: HTMLCanvasElement;
	fileId: string;
	artboard: string;
	animation: string;
	bytes: Uint8Array;
	repeat: boolean;
	time: number;
	origin: number;
	started: number;
	playing: boolean;
	duration: number;
	speed: number;
	fps: number;
	frames: number;
	kind: RiveKind;
	reported?: RiveKind;
	failed: boolean;
	width: number;
	height: number;
};

export class RivePlayback {
	#lives = new Map<string, Live>();
	#queued = new Set<Live>();
	#drawing = false;
	#frame = 0;
	#last = 0;
	#tick = (now: number) => {
		this.#frame = 0;
		const previous = this.#last;
		this.#last = now;
		let playing = false;
		for (const live of this.#lives.values()) {
			if (!live.playing) continue;
			this.#advance(live, now, previous);
			if (live.playing) playing = true;
		}
		if (playing) this.#frame = requestAnimationFrame(this.#tick);
		else this.#last = 0;
	};

	constructor(
		private frame: HTMLElement,
		private emit: (type: string, detail: object) => void,
	) {}

	sync(layers: RiveLayer[], sources: Sources): void {
		const ids = new Set(layers.map((layer) => layer.id));
		for (const [id, live] of this.#lives)
			if (!ids.has(id)) this.#drop(id, live);
		for (const layer of layers) {
			const canvas = this.frame.querySelector<HTMLCanvasElement>(
				`canvas[data-layer="${CSS.escape(layer.id)}"]`,
			);
			const source = sources.get(layer.fileId);
			if (!canvas || !source) continue;
			let live = this.#lives.get(layer.id);
			if (!live || live.canvas !== canvas) {
				if (live) this.#drop(layer.id, live);
				live = {
					id: layer.id,
					canvas,
					fileId: layer.fileId,
					artboard: layer.artboard,
					animation: layer.animation,
					bytes: riveBytes(source),
					repeat: layer.repeat,
					time: layer.time,
					origin: layer.time,
					started: 0,
					playing: false,
					duration: 0,
					speed: 1,
					fps: 0,
					frames: 0,
					kind: "linear",
					failed: false,
					width: layer.width,
					height: layer.height,
				};
				this.#lives.set(layer.id, live);
			}
			if (live.fileId !== layer.fileId) live.bytes = riveBytes(source);
			live.fileId = layer.fileId;
			live.artboard = layer.artboard;
			live.animation = layer.animation;
			live.repeat = layer.repeat;
			live.fit = layer.fit;
			live.alignment = layer.alignment;
			live.values = layer.values && structuredClone(layer.values);
			live.width = layer.width;
			live.height = layer.height;
			if (!live.playing) live.time = layer.time;
			this.#queued.add(live);
		}
		void this.#flush();
	}

	async play(layer: RiveLayer): Promise<void> {
		const live = this.#lives.get(layer.id);
		if (!live) throw new Error(`${layer.animation} could not be read`);
		await this.#draw(live);
		let time = layer.time;
		if (live.duration > 0 && time >= live.duration - 0.0005) time = 0;
		live.time = time;
		live.origin = time;
		live.started = performance.now();
		live.playing = true;
		live.repeat = layer.repeat;
		if (time !== layer.time) await this.#draw(live);
		this.#arm();
	}

	pause(id: string): number | undefined {
		const live = this.#lives.get(id);
		if (!live?.playing) return;
		live.playing = false;
		if (!this.#anyPlaying()) this.#stopClock();
		return live.time;
	}

	stop(): void {
		for (const live of this.#lives.values()) live.playing = false;
		this.#stopClock();
	}

	isPlaying(id: string): boolean {
		return this.#lives.get(id)?.playing ?? false;
	}

	kind(id: string): RiveKind | undefined {
		return this.#lives.get(id)?.reported;
	}

	release(): void {
		this.stop();
		for (const [id, live] of this.#lives) this.#drop(id, live);
	}

	#drop(id: string, live: Live): void {
		this.#lives.delete(id);
		this.#queued.delete(live);
		void releaseRiveCanvas(live.canvas);
	}

	#anyPlaying(): boolean {
		for (const live of this.#lives.values()) if (live.playing) return true;
		return false;
	}

	#stopClock(): void {
		if (this.#frame) cancelAnimationFrame(this.#frame);
		this.#frame = 0;
		this.#last = 0;
	}

	#arm(): void {
		if (this.#frame) return;
		this.#last = 0;
		this.#frame = requestAnimationFrame(this.#tick);
	}

	#advance(live: Live, now: number, previous: number): void {
		if (live.kind === "stateMachine") {
			if (previous) live.time += ((now - previous) / 1000) * live.speed;
			this.#queued.add(live);
			void this.#flush();
			return;
		}
		let time = live.origin + ((now - live.started) / 1000) * live.speed;
		if (live.duration > 0 && time >= live.duration) {
			if (live.repeat) {
				time %= live.duration;
				live.origin = time;
				live.started = now;
			} else {
				live.time = live.duration;
				live.playing = false;
				this.#queued.add(live);
				void this.#flush();
				this.emit("rive-time", { id: live.id, time: live.duration });
				return;
			}
		}
		live.time = time;
		this.#queued.add(live);
		void this.#flush();
	}

	async #draw(live: Live): Promise<void> {
		const requested = live.time;
		const info = await drawRiveFrame({
			fileId: live.fileId,
			bytes: live.bytes,
			artboard: live.artboard,
			animation: live.animation,
			fit: live.fit,
			alignment: live.alignment,
			values: live.values,
			layer: live.id,
			time: requested,
			canvas: live.canvas,
			width: live.width,
			height: live.height,
			repeat: live.repeat,
		});
		live.duration = info.duration;
		live.speed = info.speed;
		live.kind = info.kind;
		if (live.fps !== info.fps || live.frames !== info.frames) {
			live.fps = info.fps;
			live.frames = info.frames;
			this.emit("rive-span", {
				id: live.id,
				fps: info.fps,
				frames: info.frames,
			});
		}
		if (live.reported !== info.kind) {
			live.reported = info.kind;
			this.emit("rive-kind", { id: live.id, kind: info.kind });
		}
		const current = Math.abs(live.time - requested) < 0.0005;
		if (current && info.ended) {
			live.playing = false;
			live.time = info.time;
			if (!this.#anyPlaying()) this.#stopClock();
			this.emit("rive-time", { id: live.id, time: info.time });
		} else if (current && info.time + 0.0005 < requested) {
			live.time = info.time;
			live.origin = info.time;
			live.started = performance.now();
		}
		if (current) this.emit("rive-clock", { id: live.id, time: live.time });
	}

	async #flush(): Promise<void> {
		if (this.#drawing) return;
		this.#drawing = true;
		try {
			while (this.#queued.size) {
				const batch = [...this.#queued];
				this.#queued.clear();
				for (const live of batch) {
					if (!this.#lives.has(live.id)) continue;
					try {
						await this.#draw(live);
						live.failed = false;
					} catch (error) {
						live.playing = false;
						if (live.failed) continue;
						live.failed = true;
						this.emit("rive-error", {
							message: error instanceof Error ? error.message : String(error),
						});
					}
				}
			}
		} finally {
			this.#drawing = false;
			if (this.#queued.size) void this.#flush();
		}
	}
}
