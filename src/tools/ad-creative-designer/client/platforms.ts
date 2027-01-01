import type { Design, DesignImage } from "./api.js";

export type Size = { width: number; height: number };
type Platform = {
	label: string;
	maxBytes: number;
	maxImages: number;
	severalImages: { ratios: Design["ratio"][]; warning: string };
	sizes: Partial<Record<Design["ratio"], Size>>;
};

export const platforms: Record<Design["platform"], Platform> = {
	x: {
		label: "X",
		maxBytes: 5_000_000,
		maxImages: 20,
		severalImages: {
			ratios: ["4:5", "1:1", "16:9"],
			warning:
				"Mixed ratios: X shows every image at the same height, so a wide one makes the tall ones much smaller.",
		},
		sizes: {
			"4:5": { width: 3276, height: 4095 },
			"1:1": { width: 4096, height: 4096 },
			"16:9": { width: 4096, height: 2304 },
		},
	},
	linkedin: {
		label: "LinkedIn",
		maxBytes: 5_000_000,
		maxImages: 20,
		severalImages: {
			ratios: ["4:5", "1:1"],
			warning:
				"LinkedIn posts with several images need one ratio for all of them: 4:5 or 1:1.",
		},
		sizes: {
			"4:5": { width: 2160, height: 2700 },
			"1:1": { width: 2160, height: 2160 },
			"16:9": { width: 1920, height: 1080 },
			"1.91:1": { width: 1200, height: 627 },
		},
	},
};

export const ratioOf = (design: Design, image: DesignImage) =>
	image.ratio ?? design.ratio;

export const longestEdge = Math.max(
	...Object.values(platforms).flatMap((platform) =>
		Object.values(platform.sizes).flatMap((size) =>
			size ? [size.width, size.height] : [],
		),
	),
);

export function sizeOf(design: Design, image: DesignImage): Size {
	const ratio = ratioOf(design, image);
	const size = platforms[design.platform].sizes[ratio];
	if (!size)
		throw new Error(`${ratio} is not available for ${design.platform}`);
	return size;
}

export function warningFor(design: Design): string {
	if (design.images.length === 1) return "";
	const { ratios, warning } = platforms[design.platform].severalImages;
	const used = new Set(design.images.map((image) => ratioOf(design, image)));
	return used.size > 1 || [...used].some((ratio) => !ratios.includes(ratio))
		? warning
		: "";
}
