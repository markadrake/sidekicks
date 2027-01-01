import type { DesignImage, LeafLayer, RiveLayer } from "./api.js";
import { canvasWidth, drawStill, flattened, type Sources } from "./render.js";
import { drawRiveFrame, releaseRiveCanvas, riveBytes } from "./rive-draw.js";
import {
	encodeMp4,
	evenSize,
	leadingPlay,
	type RivePlay,
	shownTime,
	videoSamples,
} from "./video.js";

type Slice =
	| { kind: "still"; canvas: HTMLCanvasElement }
	| { kind: "rive"; layer: RiveLayer };

const boxOf = (layer: RiveLayer, layoutHeight: number) => {
	const { width, height } = layer;
	return {
		left: layer.lockCenterX ? (canvasWidth - width) / 2 : layer.x,
		top: layer.lockCenterY ? (layoutHeight - height) / 2 : layer.y,
		width,
		height,
	};
};

export async function recordVideo(
	grouped: DesignImage,
	layoutHeight: number,
	sources: Sources,
): Promise<{ blob: Blob; width: number; height: number; seconds: number }> {
	const size = evenSize(canvasWidth, layoutHeight);
	const image = await flattened(grouped, layoutHeight, sources);
	const rives = image.layers.filter(
		(layer): layer is RiveLayer => layer.kind === "rive" && !layer.hidden,
	);
	const canvases = new Map<string, HTMLCanvasElement>();
	const timing = new Map<string, RivePlay>();
	try {
		for (const layer of rives) {
			const source = sources.get(layer.fileId);
			if (!source) continue;
			const canvas = document.createElement("canvas");
			canvases.set(layer.id, canvas);
			const first = await drawRiveFrame({
				fileId: layer.fileId,
				bytes: riveBytes(source),
				artboard: layer.artboard,
				animation: layer.animation,
				time: 0,
				canvas,
				width: layer.width,
				height: layer.height,
			});
			const info =
				first.duration > 0
					? first
					: await drawRiveFrame({
							fileId: layer.fileId,
							bytes: riveBytes(source),
							artboard: layer.artboard,
							animation: layer.animation,
							time: 1_000_000,
							canvas,
							width: layer.width,
							height: layer.height,
						});
			timing.set(layer.id, {
				duration: info.duration,
				speed: info.speed,
				fps: info.fps > 0 ? info.fps : 60,
			});
		}
		const lead = leadingPlay([...timing.values()]);
		if (!lead)
			throw new Error(
				"A video plays a Rive animation. This creative has none with a length.",
			);
		const plays = image.plays ?? 1;
		const { count, frameSeconds } = videoSamples(lead, plays);
		const slices: Slice[] = [];
		let batch: LeafLayer[] = [];
		let background = true;
		const flush = async () => {
			if (!batch.length && !background) return;
			slices.push({
				kind: "still",
				canvas: await drawStill(
					image,
					batch,
					layoutHeight,
					size,
					sources,
					background,
				),
			});
			batch = [];
			background = false;
		};
		for (const layer of image.layers) {
			if (layer.hidden) continue;
			if (layer.kind === "rive") {
				await flush();
				slices.push({ kind: "rive", layer });
			} else batch.push(layer);
		}
		await flush();
		const output = document.createElement("canvas");
		output.width = size.width;
		output.height = size.height;
		const context = output.getContext("2d");
		if (!context) throw new Error("The video could not be drawn");
		const scaleX = size.width / canvasWidth;
		const scaleY = size.height / layoutHeight;
		const blob = await encodeMp4(
			size.width,
			size.height,
			frameSeconds,
			async (index) => {
				const elapsed = index * frameSeconds;
				for (const layer of rives) {
					const play = timing.get(layer.id);
					const canvas = canvases.get(layer.id);
					const source = sources.get(layer.fileId);
					if (!play || !canvas || !source || !(play.duration > 0)) continue;
					await drawRiveFrame({
						fileId: layer.fileId,
						bytes: riveBytes(source),
						artboard: layer.artboard,
						animation: layer.animation,
						time: shownTime(play, plays, elapsed),
						canvas,
						width: layer.width,
						height: layer.height,
					});
				}
				context.setTransform(1, 0, 0, 1, 0, 0);
				context.clearRect(0, 0, size.width, size.height);
				for (const slice of slices) {
					if (slice.kind === "still") {
						context.setTransform(1, 0, 0, 1, 0, 0);
						context.drawImage(slice.canvas, 0, 0);
						continue;
					}
					const canvas = canvases.get(slice.layer.id);
					if (!canvas) continue;
					const { left, top, width, height } = boxOf(slice.layer, layoutHeight);
					context.setTransform(scaleX, 0, 0, scaleY, 0, 0);
					context.translate(left + width / 2, top + height / 2);
					context.rotate((slice.layer.rotation * Math.PI) / 180);
					context.drawImage(canvas, -width / 2, -height / 2, width, height);
				}
				return output;
			},
			count,
		);
		return {
			blob,
			width: size.width,
			height: size.height,
			seconds: count * frameSeconds,
		};
	} finally {
		await Promise.all([...canvases.values()].map(releaseRiveCanvas));
	}
}
