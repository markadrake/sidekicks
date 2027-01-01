import type { components } from "../generated/api.js";

type Schemas = components["schemas"];
export type TextLayer = Schemas["TextLayer"];
export type ImageLayer = Schemas["ImageLayer"];
export type GradientLayer = Schemas["GradientLayer"];
export type RiveLayer = Schemas["RiveLayer"];
export type RiveArtboard = Schemas["RiveArtboard"];
export type RiveValue = Schemas["RiveValue"];
export type LineLayer = Schemas["LineLayer"];
export type BoxLayer = Schemas["BoxLayer"];
export type Shadow = Schemas["Shadow"];
export type GroupLayer = Schemas["GroupLayer"];
export type GroupChildPosition = Schemas["GroupChildPosition"];
export type Layer = LeafLayer | GroupLayer;
export type LeafLayer =
	| TextLayer
	| ImageLayer
	| GradientLayer
	| RiveLayer
	| LineLayer
	| BoxLayer
	| IconLayer;
export type PaletteColor = Schemas["PaletteColor"];
export type TypeStyle = Schemas["TypeStyle"];
export type Brand = Schemas["Brand"];
export type GradientStop = Schemas["GradientStop"];
export type Gradient = Schemas["LinearGradient"] | Schemas["RadialGradient"];
export type DesignImage = Schemas["Image"];
export type DesignSummary = Schemas["DesignSummary"];
export type Design = Schemas["DesignToSave"];
export type ImageFile = Schemas["ImageFile"];
export type FontFiles = Schemas["FontFiles"];
export type Icon = Schemas["Icon"];
export type IconSource = Schemas["IconSearch"]["source"];
export type IconRequest = Schemas["IconRequest"];
export type IconLayer = Schemas["IconLayer"];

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
	listBrands: () => call<Schemas["Brands"]>("brands"),
	saveBrand: (brand: Schemas["BrandToSave"]) => call<Brand>("brands", brand),
	deleteBrand: (id: string) => call<{ id: string }>("brands/delete", { id }),
	getPalette: () => call<Schemas["Palette"]>("palette"),
	savePalette: (colors: PaletteColor[]) =>
		call<Schemas["Palette"]>("palette", { colors }),
	getTypeStyles: () => call<Schemas["TypeStyles"]>("type-styles"),
	saveTypeStyles: (styles: TypeStyle[]) =>
		call<Schemas["TypeStyles"]>("type-styles", { styles }),
	listFonts: () => call<Schemas["FontNames"]>("fonts"),
	getFont: (name: string) => call<FontFiles>("fonts/get", { name }),
	uploadImage: (file: ImageFile) => call<{ id: string }>("images", file),
	getImage: (id: string) => call<ImageFile>("images/get", { id }),
	searchIcons: (search: Schemas["IconSearch"]) =>
		call<Schemas["IconResults"]>("icons/search", search),
	getIcon: (icon: IconRequest) =>
		call<Schemas["IconMarkup"]>("icons/get", icon),
};
