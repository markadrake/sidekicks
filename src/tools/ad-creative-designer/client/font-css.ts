import type { DesignImage, FontFiles } from "./api.js";

export const fontsOf = (images: DesignImage[]) => [
	...new Set(
		images.flatMap(({ layers }) =>
			layers.flatMap((layer) => (layer.kind === "text" ? [layer.font] : [])),
		),
	),
];

export const toFontCss = (name: string, { files }: FontFiles) =>
	files
		.map(
			({ minWeight, maxWeight, data, style }) =>
				`@font-face { font-family: ${JSON.stringify(name)}; font-style: ${style ?? "normal"}; font-weight: ${minWeight} ${maxWeight}; src: url(data:font/sfnt;base64,${data}); }`,
		)
		.join("\n");
