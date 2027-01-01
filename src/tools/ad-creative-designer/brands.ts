import { randomUUID } from "node:crypto";
import { database } from "../../server/database.ts";
import { HttpError } from "../../server/tool.ts";
import type { components } from "./generated/api.d.ts";

type Schemas = components["schemas"];
type Brand = Schemas["Brand"];

database.exec(`
	CREATE TABLE IF NOT EXISTS ad_creative_designer_brands (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		colors TEXT NOT NULL,
		type_styles TEXT NOT NULL,
		logo TEXT
	) STRICT;
`);

const selectBrands = database.prepare(
	"SELECT * FROM ad_creative_designer_brands",
);
const insertBrand = database.prepare(
	"INSERT INTO ad_creative_designer_brands (name, colors, type_styles, logo, id) VALUES (?, ?, ?, ?, ?)",
);
const updateBrand = database.prepare(
	"UPDATE ad_creative_designer_brands SET name = ?, colors = ?, type_styles = ?, logo = ? WHERE id = ?",
);
const removeBrand = database.prepare(
	"DELETE FROM ad_creative_designer_brands WHERE id = ?",
);

function brandOf(row: Record<string, unknown>): Brand {
	const brand: Brand = {
		id: String(row.id),
		name: String(row.name),
		colors: JSON.parse(String(row.colors)),
		typeStyles: JSON.parse(String(row.type_styles)),
	};
	if (row.logo !== null) brand.logo = String(row.logo);
	return brand;
}

export function listBrands(): Schemas["Brands"] {
	return {
		brands: selectBrands
			.all()
			.map((row) => brandOf(row))
			.sort((one, other) => one.name.localeCompare(other.name)),
	};
}

export function saveBrand({
	id,
	name,
	colors,
	typeStyles,
	logo,
}: Schemas["BrandToSave"]): Brand {
	const trimmed = name.trim();
	if (!trimmed) throw new HttpError(400, "A brand name cannot be blank");
	const { brands } = listBrands();
	if (id && !brands.some((brand) => brand.id === id))
		throw new HttpError(404, "Brand not found");
	const taken = brands.find(
		(brand) =>
			brand.id !== id && brand.name.toLowerCase() === trimmed.toLowerCase(),
	);
	if (taken)
		throw new HttpError(400, `A brand named "${taken.name}" already exists`);
	const saved: Brand = {
		id: id ?? randomUUID(),
		name: trimmed,
		colors,
		typeStyles,
		...(logo ? { logo } : {}),
	};
	(id ? updateBrand : insertBrand).run(
		saved.name,
		JSON.stringify(colors),
		JSON.stringify(typeStyles),
		logo ?? null,
		saved.id,
	);
	return saved;
}

export function deleteBrand(id: string): void {
	if (!removeBrand.run(id).changes) throw new HttpError(404, "Brand not found");
}

export function hasBrand(id: string): boolean {
	return listBrands().brands.some((brand) => brand.id === id);
}
