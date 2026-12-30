import { database } from "../../server/database.ts";
import type { components } from "./generated/api.d.ts";

type Palette = components["schemas"]["Palette"];

database.exec(`
	CREATE TABLE IF NOT EXISTS ad_creative_designer_palette (
		position INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		color TEXT NOT NULL
	) STRICT;
`);

const selectColors = database.prepare(
	"SELECT name, color FROM ad_creative_designer_palette ORDER BY position",
);
const removeColors = database.prepare(
	"DELETE FROM ad_creative_designer_palette",
);
const insertColor = database.prepare(
	"INSERT INTO ad_creative_designer_palette (position, name, color) VALUES (?, ?, ?)",
);

export function getPalette(): Palette {
	return {
		colors: selectColors.all().map((row) => ({
			name: String(row.name),
			color: String(row.color),
		})),
	};
}

export function savePalette({ colors }: Palette): Palette {
	database.exec("BEGIN IMMEDIATE");
	try {
		removeColors.run();
		for (const [position, { name, color }] of colors.entries())
			insertColor.run(position, name, color);
		database.exec("COMMIT");
	} catch (cause) {
		database.exec("ROLLBACK");
		throw cause;
	}
	return getPalette();
}
