import type { Design } from "./api.js";

export type Size = { width: number; height: number };
type Platform = {
	label: string;
	maxBytes: number;
	sizes: Partial<Record<Design["ratio"], Size>>;
};

export const platforms: Record<Design["platform"], Platform> = {
	x: {
		label: "X",
		maxBytes: 5_000_000,
		sizes: {
			"4:5": { width: 3276, height: 4095 },
			"1:1": { width: 4096, height: 4096 },
			"16:9": { width: 4096, height: 2304 },
		},
	},
	linkedin: {
		label: "LinkedIn",
		maxBytes: 5_000_000,
		sizes: {
			"4:5": { width: 2160, height: 2700 },
			"1:1": { width: 2160, height: 2160 },
			"16:9": { width: 1920, height: 1080 },
			"1.91:1": { width: 1200, height: 627 },
		},
	},
};

export function sizeOf({ platform, ratio }: Design): Size {
	const size = platforms[platform].sizes[ratio];
	if (!size) throw new Error(`${ratio} is not available for ${platform}`);
	return size;
}
