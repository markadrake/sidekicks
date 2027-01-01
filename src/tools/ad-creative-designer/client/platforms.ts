import type { DesignImage } from "./api.js";

type Sized = Pick<DesignImage, "platform" | "ratio">;

export type Size = { width: number; height: number };
type Platform = {
	label: string;
	maxBytes: number;
	severalImages: { ratios: Sized["ratio"][]; warning: string };
	sizes: Partial<Record<Sized["ratio"], Size>>;
};

export const maxCreatives = 20;

export const platforms: Record<Sized["platform"], Platform> = {
	x: {
		label: "X",
		maxBytes: 5_000_000,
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

export const longestEdge = Math.max(
	...Object.values(platforms).flatMap((platform) =>
		Object.values(platform.sizes).flatMap((size) =>
			size ? [size.width, size.height] : [],
		),
	),
);

export function sizeOf({ platform, ratio }: Sized): Size {
	const size = platforms[platform].sizes[ratio];
	if (!size) throw new Error(`${ratio} is not available for ${platform}`);
	return size;
}

export function warningFor(images: Sized[]): string {
	return Object.entries(platforms)
		.flatMap(([name, { severalImages }]) => {
			const own = images.filter((image) => image.platform === name);
			if (own.length < 2) return [];
			const { ratios, warning } = severalImages;
			const used = new Set(own.map((image) => image.ratio));
			return used.size > 1 || [...used].some((ratio) => !ratios.includes(ratio))
				? [warning]
				: [];
		})
		.join(" ");
}
