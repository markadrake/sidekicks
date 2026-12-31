import type { Design, DesignImage, ImageFile, Layer } from "./api.js";
import { ratioOf, sizeOf } from "./platforms.js";
import { canvasHeight } from "./render.js";

const kind = "ad-creative-designer/creative";

type Copied = {
	kind: typeof kind;
	image: DesignImage;
	ratio: Design["ratio"];
	height: number;
	files: Record<string, ImageFile>;
};

export function toText(
	design: Design,
	image: DesignImage,
	files: Copied["files"],
): string {
	const copied: Copied = {
		kind,
		image,
		ratio: ratioOf(design, image),
		height: canvasHeight(sizeOf(design, image)),
		files,
	};
	return JSON.stringify(copied);
}

export function fromText(text: string): Copied | undefined {
	if (!text.includes(kind)) return;
	try {
		const copied: Copied = JSON.parse(text);
		return copied.kind === kind && Array.isArray(copied.image.layers)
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
