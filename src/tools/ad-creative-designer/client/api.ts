import type { components } from "../generated/api.js";

type Schemas = components["schemas"];
export type TextLayer = Schemas["TextLayer"];
export type ImageLayer = Schemas["ImageLayer"];
export type ShapeLayer = Schemas["ShapeLayer"];
export type PatternLayer = Schemas["PatternLayer"];
export type InnerGroup = Schemas["InnerGroup"];
export type GroupLayer = Schemas["GroupLayer"];
export type Layer = Schemas["Image"]["layers"][number];
export type AnyLayer = Layer | InnerGroup;
export type Fill = Schemas["ShapeLayer"]["fill"];
export type Border = Schemas["Border"];
export type PaletteColor = Schemas["PaletteColor"];
export type GradientStop = Schemas["GradientStop"];
export type Gradient = Schemas["LinearGradient"] | Schemas["RadialGradient"];
export type DesignImage = Schemas["Image"];
export type DesignSummary = Schemas["DesignSummary"];
export type Design = Schemas["DesignToSave"];
export type ImageFile = Schemas["ImageFile"];

async function call<Result>(path: string, body?: object): Promise<Result> {
	const response = await fetch(`/api/ad-creative-designer/${path}`, {
		method: body ? "POST" : "GET",
		headers: { "content-type": "application/json" },
		body: body && JSON.stringify(body),
	});
	const result = await response.json();
	if (!response.ok) throw new Error(result.error);
	return result;
}

export const api = {
	listDesigns: () => call<{ designs: DesignSummary[] }>("designs"),
	getDesign: (id: string) => call<Schemas["Design"]>("designs/get", { id }),
	saveDesign: (design: Design) => call<{ id: string }>("designs", design),
	deleteDesign: (id: string) => call<{ id: string }>("designs/delete", { id }),
	getPalette: () => call<Schemas["Palette"]>("palette"),
	savePalette: (colors: PaletteColor[]) =>
		call<Schemas["Palette"]>("palette", { colors }),
	uploadImage: (file: ImageFile) => call<{ id: string }>("images", file),
	getImage: (id: string) => call<ImageFile>("images/get", { id }),
};
