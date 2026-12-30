import { createHash, randomUUID } from "node:crypto";
import { database } from "../../server/database.ts";
import { type HandlersFor, HttpError } from "../../server/tool.ts";
import type { components, operations } from "./generated/api.d.ts";

type Schemas = components["schemas"];
type Content = Pick<Schemas["Design"], "platform" | "ratio" | "images">;

database.exec(`
	CREATE TABLE IF NOT EXISTS ad_creative_designer_designs (
		id TEXT PRIMARY KEY,
		title TEXT NOT NULL,
		description TEXT NOT NULL,
		content TEXT NOT NULL,
		saved_at TEXT NOT NULL
	) STRICT;
	CREATE TABLE IF NOT EXISTS ad_creative_designer_images (
		id TEXT PRIMARY KEY,
		media_type TEXT NOT NULL,
		data BLOB NOT NULL
	) STRICT;
`);

const selectDesigns = database.prepare(
	"SELECT * FROM ad_creative_designer_designs ORDER BY saved_at DESC",
);
const selectDesign = database.prepare(
	"SELECT * FROM ad_creative_designer_designs WHERE id = ?",
);
const insertDesign = database.prepare(
	"INSERT INTO ad_creative_designer_designs (title, description, content, saved_at, id) VALUES (?, ?, ?, ?, ?)",
);
const updateDesign = database.prepare(
	"UPDATE ad_creative_designer_designs SET title = ?, description = ?, content = ?, saved_at = ? WHERE id = ?",
);
const removeDesign = database.prepare(
	"DELETE FROM ad_creative_designer_designs WHERE id = ?",
);
const selectImage = database.prepare(
	"SELECT * FROM ad_creative_designer_images WHERE id = ?",
);
const insertImage = database.prepare(
	"INSERT OR IGNORE INTO ad_creative_designer_images (id, media_type, data) VALUES (?, ?, ?)",
);
const removeUnusedImages = database.prepare(`
	DELETE FROM ad_creative_designer_images WHERE id NOT IN (
		SELECT node.atom
		FROM ad_creative_designer_designs AS design, json_tree(design.content) AS node
		WHERE node.key = 'imageId'
	)
`);

function checkContent({ platform, ratio, images }: Content): void {
	if (platform === "x" && ratio === "1.91:1")
		throw new HttpError(400, "The 1.91:1 ratio is only for linkedin");
	for (const { layers } of images) {
		if (new Set(layers.map((layer) => layer.id)).size !== layers.length)
			throw new HttpError(400, "Layer ids must be unique within an image");
		for (const layer of layers) {
			if (layer.kind === "image" && !selectImage.get(layer.imageId))
				throw new HttpError(400, `Image ${layer.imageId} is not stored`);
		}
	}
}

export const handlers: HandlersFor<operations> = {
	listDesigns: () => ({
		designs: selectDesigns.all().map((row) => {
			const { platform, ratio } = JSON.parse(String(row.content)) as Content;
			return {
				id: String(row.id),
				title: String(row.title),
				description: String(row.description),
				platform,
				ratio,
				savedAt: String(row.saved_at),
			};
		}),
	}),

	getDesign: ({ id }) => {
		const row = selectDesign.get(id);
		if (!row) throw new HttpError(404, "Design not found");
		return {
			id,
			title: String(row.title),
			description: String(row.description),
			...(JSON.parse(String(row.content)) as Content),
		};
	},

	saveDesign: ({ id, title, description, ...content }) => {
		checkContent(content);
		const savedId = id ?? randomUUID();
		const { changes } = (id ? updateDesign : insertDesign).run(
			title,
			description,
			JSON.stringify(content),
			new Date().toISOString(),
			savedId,
		);
		if (!changes) throw new HttpError(404, "Design not found");
		return { id: savedId };
	},

	deleteDesign: ({ id }) => {
		if (!removeDesign.run(id).changes)
			throw new HttpError(404, "Design not found");
		removeUnusedImages.run();
		return { id };
	},

	uploadImage: ({ mediaType, data }) => {
		const bytes = Buffer.from(data, "base64");
		const id = createHash("sha256").update(bytes).digest("hex");
		insertImage.run(id, mediaType, bytes);
		return { id };
	},

	getImage: ({ id }) => {
		const row = selectImage.get(id);
		if (!row) throw new HttpError(404, "Image not found");
		return {
			mediaType: row.media_type as Schemas["ImageFile"]["mediaType"],
			data: Buffer.from(row.data as Uint8Array).toString("base64"),
		};
	},
};
