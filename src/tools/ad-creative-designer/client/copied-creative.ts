import type { DesignImage, ImageFile, Layer } from "./api.js";
import { platforms } from "./platforms.js";

const kind = "ad-creative-designer/creative";

type Copied = {
	kind: typeof kind;
	image: DesignImage;
	files: Record<string, ImageFile>;
};

export function toText(image: DesignImage, files: Copied["files"]): string {
	const copied: Copied = {
		kind,
		image,
		files,
	};
	return JSON.stringify(copied);
}

export function fromText(text: string): Copied | undefined {
	if (!text.includes(kind)) return;
	try {
		const copied: Copied = JSON.parse(text);
		return copied.kind === kind &&
			Array.isArray(copied.image.layers) &&
			platforms[copied.image.platform]?.sizes[copied.image.ratio]
			? copied
			: undefined;
	} catch {
		return;
	}
}

export const layersType = "application/x-ad-creative-designer-layers+json";

export type CopiedLayers = {
	layers: Layer[];
	files: Record<string, ImageFile>;
};
