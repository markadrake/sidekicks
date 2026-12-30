import type { AnyLayer, InnerGroup, Layer } from "./api.js";

export const withChildren = (layer: AnyLayer): AnyLayer[] =>
	layer.kind === "group"
		? [layer, ...(layer.children as AnyLayer[]).flatMap(withChildren)]
		: [layer];

export function siblingsOf(
	layers: AnyLayer[],
	id: string,
): AnyLayer[] | undefined {
	if (layers.some((layer) => layer.id === id)) return layers;
	for (const layer of layers) {
		if (layer.kind !== "group") continue;
		const found = siblingsOf(layer.children, id);
		if (found) return found;
	}
	return undefined;
}

export const canNest = (layer: Layer): layer is Layer & InnerGroup =>
	layer.kind !== "group" ||
	(layer.children as AnyLayer[]).every((child) => child.kind !== "group");
