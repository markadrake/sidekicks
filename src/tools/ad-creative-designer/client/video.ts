export type RivePlay = {
	duration: number;
	speed: number;
	fps: number;
};

export type VideoSamples = {
	count: number;
	frameSeconds: number;
};

export const noAnimation =
	"A video plays a Rive animation. This creative has none with a length.";

const even = (value: number) => {
	const rounded = Math.max(2, Math.round(value));
	return rounded % 2 === 0 ? rounded : rounded + 1;
};

export const evenSize = (width: number, height: number) => ({
	width: even(width),
	height: even(height),
});

const rateOf = (speed: number) => (speed > 0 ? speed : 1);

export function playSeconds({ duration, speed }: RivePlay): number {
	if (!(duration > 0)) return 0;
	return duration / rateOf(speed);
}

export function leadingPlay(plays: RivePlay[]): RivePlay | undefined {
	let best: RivePlay | undefined;
	let longest = 0;
	for (const play of plays) {
		const seconds = playSeconds(play);
		if (seconds > longest) {
			best = play;
			longest = seconds;
		}
	}
	return best;
}

export function videoSamples(play: RivePlay, plays: number): VideoSamples {
	const fps = play.fps > 0 ? play.fps : 30;
	const timelineFrames = Math.max(1, Math.round(play.duration * fps));
	const times = Math.max(1, Math.round(plays));
	return {
		count: timelineFrames * times,
		frameSeconds: 1 / (fps * rateOf(play.speed)),
	};
}

export function shownTime(
	play: RivePlay,
	plays: number,
	elapsed: number,
): number {
	if (!(play.duration > 0)) return 0;
	const along = Math.max(0, elapsed) * rateOf(play.speed);
	const limit = play.duration * Math.max(1, Math.round(plays));
	if (along >= limit) return play.duration;
	return along % play.duration;
}

type Sample = {
	data: Uint8Array;
	duration: number;
	key: boolean;
};

const concat = (...parts: Uint8Array[]) => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
};

const u32 = (value: number) => {
	const bytes = new Uint8Array(4);
	new DataView(bytes.buffer).setUint32(0, value);
	return bytes;
};

const u16 = (value: number) => {
	const bytes = new Uint8Array(2);
	new DataView(bytes.buffer).setUint16(0, value);
	return bytes;
};

const fixed = (value: number) => u32(Math.round(value * 65536));

const text = (value: string) => new TextEncoder().encode(value);

const box = (type: string, ...content: Uint8Array[]) => {
	const body = concat(...content);
	return concat(u32(8 + body.length), text(type), body);
};

const full = (
	type: string,
	version: number,
	flags: number,
	...content: Uint8Array[]
) => box(type, u32((version << 24) | flags), ...content);

const matrix = () =>
	concat(
		fixed(1),
		u32(0),
		u32(0),
		u32(0),
		fixed(1),
		u32(0),
		u32(0),
		u32(0),
		u32(0x40000000),
	);

export function mp4FromSamples(
	width: number,
	height: number,
	timescale: number,
	description: Uint8Array,
	samples: Sample[],
): Uint8Array {
	const duration = samples.reduce((sum, sample) => sum + sample.duration, 0);
	const keys = samples.flatMap((sample, index) =>
		sample.key ? [u32(index + 1)] : [],
	);
	const avc1 = concat(
		new Uint8Array(6),
		u16(1),
		u16(0),
		u16(0),
		new Uint8Array(12),
		u16(width),
		u16(height),
		u32(0x00480000),
		u32(0x00480000),
		u32(0),
		u16(1),
		new Uint8Array(32),
		u16(0x0018),
		u16(0xffff),
		box("avcC", description),
	);
	const moov = box(
		"moov",
		full(
			"mvhd",
			0,
			0,
			u32(0),
			u32(0),
			u32(timescale),
			u32(duration),
			fixed(1),
			u16(0x0100),
			new Uint8Array(10),
			matrix(),
			new Uint8Array(24),
			u32(2),
		),
		box(
			"trak",
			full(
				"tkhd",
				0,
				7,
				u32(0),
				u32(0),
				u32(1),
				u32(0),
				u32(duration),
				new Uint8Array(8),
				u16(0),
				u16(0),
				u16(0),
				u16(0),
				matrix(),
				fixed(width),
				fixed(height),
			),
			box(
				"mdia",
				full(
					"mdhd",
					0,
					0,
					u32(0),
					u32(0),
					u32(timescale),
					u32(duration),
					u16(0x55c4),
					u16(0),
				),
				full(
					"hdlr",
					0,
					0,
					u32(0),
					text("vide"),
					new Uint8Array(12),
					text("VideoHandler\0"),
				),
				box(
					"minf",
					full("vmhd", 0, 1, u16(0), u16(0), u16(0), u16(0)),
					box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
					box(
						"stbl",
						full(
							"stsd",
							0,
							0,
							u32(1),
							concat(u32(8 + avc1.length), text("avc1"), avc1),
						),
						full(
							"stts",
							0,
							0,
							u32(samples.length),
							...samples.flatMap((sample) => [u32(1), u32(sample.duration)]),
						),
						full("stss", 0, 0, u32(keys.length), ...keys),
						full("stsc", 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
						full(
							"stsz",
							0,
							0,
							u32(0),
							u32(samples.length),
							...samples.map((sample) => u32(sample.data.length)),
						),
						full("stco", 0, 0, u32(1), u32(0)),
					),
				),
			),
		),
	);
	const ftyp = box("ftyp", text("isom"), u32(0), text("isom"), text("avc1"));
	const mdat = box("mdat", ...samples.map((sample) => sample.data));
	const file = concat(ftyp, moov, mdat);
	const view = new DataView(file.buffer);
	const stco = file.length - mdat.length - 4;
	view.setUint32(stco, ftyp.length + moov.length + 8);
	return file;
}

const timescale = 1_000_000;

export async function encodeMp4(
	width: number,
	height: number,
	frameSeconds: number,
	draw: (index: number) => Promise<CanvasImageSource>,
	count: number,
): Promise<Blob> {
	if (typeof VideoEncoder === "undefined")
		throw new Error("This browser cannot make an MP4");
	const support = await VideoEncoder.isConfigSupported({
		codec: "avc1.640028",
		width,
		height,
		bitrate: 6_000_000,
		avc: { format: "avc" },
	});
	if (!support.supported)
		throw new Error("This browser cannot encode an H.264 MP4 at this size");
	const samples: Sample[] = [];
	let description = new Uint8Array();
	const frameTicks = Math.max(1, Math.round(frameSeconds * timescale));
	const encoder = new VideoEncoder({
		output: (chunk, meta) => {
			const bytes = meta?.decoderConfig?.description;
			if (bytes) description = new Uint8Array(bytes as ArrayBuffer);
			const data = new Uint8Array(chunk.byteLength);
			chunk.copyTo(data);
			samples.push({
				data,
				duration: frameTicks,
				key: chunk.type === "key",
			});
		},
		error: () => undefined,
	});
	let failed: Error | undefined;
	encoder.addEventListener("error", () => {
		failed = new Error("The video could not be encoded");
	});
	encoder.configure({
		codec: "avc1.640028",
		width,
		height,
		bitrate: 6_000_000,
		framerate: Math.max(1, Math.round(1 / frameSeconds)),
		latencyMode: "quality",
		hardwareAcceleration: "prefer-hardware",
		avc: { format: "avc" },
	});
	for (let index = 0; index < count; index++) {
		if (failed) throw failed;
		if (encoder.encodeQueueSize > 8)
			await new Promise((resolve) =>
				encoder.addEventListener("dequeue", resolve, { once: true }),
			);
		const frame = new VideoFrame(await draw(index), {
			timestamp: index * frameTicks,
			duration: frameTicks,
		});
		encoder.encode(frame, { keyFrame: index % 60 === 0 });
		frame.close();
	}
	await encoder.flush();
	encoder.close();
	if (failed) throw failed;
	if (!description.length || !samples.length)
		throw new Error("The video could not be encoded");
	const file = mp4FromSamples(width, height, timescale, description, samples);
	return new Blob([file.buffer as ArrayBuffer], { type: "video/mp4" });
}
