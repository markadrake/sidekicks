import { database } from "../../server/database.ts";
import type { components } from "./generated/api.d.ts";

type TypeStyles = components["schemas"]["TypeStyles"];
type TypeStyle = components["schemas"]["TypeStyle"];

database.exec(`
	CREATE TABLE IF NOT EXISTS ad_creative_designer_type_styles (
		position INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		font TEXT NOT NULL,
		weight INTEGER NOT NULL,
		size REAL NOT NULL,
		line_height REAL NOT NULL,
		letter_spacing REAL,
		color TEXT NOT NULL,
		align TEXT NOT NULL
	) STRICT;
`);

const selectStyles = database.prepare(
	`SELECT name, font, weight, size, line_height, letter_spacing, color, align
		FROM ad_creative_designer_type_styles ORDER BY position`,
);
const removeStyles = database.prepare(
	"DELETE FROM ad_creative_designer_type_styles",
);
const insertStyle = database.prepare(
	`INSERT INTO ad_creative_designer_type_styles
		(position, name, font, weight, size, line_height, letter_spacing, color, align)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

function styleOf(row: Record<string, unknown>): TypeStyle {
	const style: TypeStyle = {
		name: String(row.name),
		font: String(row.font),
		weight: Number(row.weight),
		size: Number(row.size),
		lineHeight: Number(row.line_height),
		color: String(row.color),
		align: String(row.align) as TypeStyle["align"],
	};
	if (row.letter_spacing !== null)
		style.letterSpacing = Number(row.letter_spacing);
	return style;
}

export function getTypeStyles(): TypeStyles {
	return { styles: selectStyles.all().map((row) => styleOf(row)) };
}

export function saveTypeStyles({ styles }: TypeStyles): TypeStyles {
	database.exec("BEGIN IMMEDIATE");
	try {
		removeStyles.run();
		for (const [position, style] of styles.entries())
			insertStyle.run(
				position,
				style.name,
				style.font,
				style.weight,
				style.size,
				style.lineHeight,
				style.letterSpacing ?? null,
				style.color,
				style.align,
			);
		database.exec("COMMIT");
	} catch (cause) {
		database.exec("ROLLBACK");
		throw cause;
	}
	return getTypeStyles();
}
