import { createHash, randomUUID } from "node:crypto";
import { database } from "../../server/database.ts";
import { type HandlersFor, HttpError } from "../../server/tool.ts";
import { deleteBrand, hasBrand, listBrands, saveBrand } from "./brands.ts";
import { platforms } from "./client/platforms.ts";
import { everyLayer, isGroup } from "./client/group.ts";
import { getFont, listFonts } from "./fonts.ts";
import {
	creativesOf,
	generate,
	generateVideo,
	nameOf,
	placeholdersOf,
	riveArtboards,
} from "./generate.ts";
import type { components, operations } from "./generated/api.d.ts";
import { iconSvg, searchIcons } from "./icons.ts";
import { getPalette, savePalette } from "./palette.ts";
import { getTypeStyles, saveTypeStyles } from "./type-styles.ts";

type Schemas = components["schemas"];
type Content = Pick<Schemas["Design"], "images" | "brand" | "folder">;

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
		WHERE node.key = 'imageId' OR node.key = 'fileId'
	) AND id NOT IN (
		SELECT logo FROM ad_creative_designer_brands WHERE logo IS NOT NULL
	)
`);
const removeBrandFromDesigns = database.prepare(`
	UPDATE ad_creative_designer_designs SET content = json_remove(content, '$.brand')
	WHERE json_extract(content, '$.brand') = ?
`);

async function checkContent({ images, brand }: Content): Promise<void> {
	if (brand !== undefined && !hasBrand(brand))
		throw new HttpError(400, `Brand ${brand} does not exist`);
	for (const [index, image] of images.entries()) {
		const { platform, ratio } = image;
		if (!platforms[platform].sizes[ratio])
			throw new HttpError(
				400,
				`Creative "${nameOf(image, index)}": the ${ratio} ratio is only for linkedin, and this creative is on ${platform}`,
			);
		const layers = everyLayer(image.layers);
		if (new Set(layers.map((layer) => layer.id)).size !== layers.length)
			throw new HttpError(
				400,
				"Layer ids must be unique within an image, including the layers inside groups",
			);
		for (const layer of layers) {
			if (isGroup(layer) && layer.direction !== "overlay") {
				const missing = (["gap", "align"] as const).find(
					(key) => layer[key] === undefined,
				);
				if (missing)
					throw new HttpError(
						400,
						`Group "${layer.id}" needs ${missing}: only an overlay group can leave it out`,
					);
			}
			if (isGroup(layer) && layer.direction === "horizontal") {
				const narrow = layer.children.find(
					(child) => child.width === undefined,
				);
				if (narrow)
					throw new HttpError(
						400,
						`Layer "${narrow.id}" needs a width: it is in the horizontal group "${layer.id}", and only a vertical or overlay group gives its children one`,
					);
			}
			if (layer.kind === "icon")
				await iconSvg(layer).catch((cause: unknown) => {
					throw cause instanceof HttpError
						? new HttpError(400, cause.message)
						: cause;
				});
			if (layer.kind !== "image" && layer.kind !== "rive") continue;
			const id = layer.kind === "image" ? layer.imageId : layer.fileId;
			const stored = selectImage.get(id);
			if (!stored)
				throw new HttpError(
					400,
					layer.kind === "image"
						? `Image ${id} is not stored`
						: `Rive file ${id} is not stored`,
				);
			const riv = stored.media_type === "application/rive";
			if (layer.kind === "image" && riv)
				throw new HttpError(400, "An image layer cannot use a Rive file");
			if (layer.kind === "rive" && !riv)
				throw new HttpError(400, "A Rive layer cannot use an image file");
		}
	}
}

function readDesign(id: string): Schemas["Design"] {
	const row = selectDesign.get(id);
	if (!row) throw new HttpError(404, "Design not found");
	return {
		id,
		title: String(row.title),
		description: String(row.description),
		...(JSON.parse(String(row.content)) as Content),
	};
}

function checkLogo(logo: string): void {
	const stored = selectImage.get(logo);
	if (!stored) throw new HttpError(400, `Image ${logo} is not stored`);
	if (stored.media_type === "application/rive")
		throw new HttpError(400, "A logo cannot be a Rive file");
}

function readImage(id: string): Schemas["ImageFile"] {
	const row = selectImage.get(id);
	if (!row) throw new HttpError(404, "Image not found");
	return {
		mediaType: row.media_type as Schemas["ImageFile"]["mediaType"],
		data: Buffer.from(row.data as Uint8Array).toString("base64"),
	};
}

export const handlers: HandlersFor<operations> = {
	listDesigns: () => {
		const names = new Map(
			listBrands().brands.map(({ id, name }) => [id, name]),
		);
		const designs = selectDesigns.all().map((row) => {
			const { images, brand, folder } = JSON.parse(
				String(row.content),
			) as Content;
			return {
				id: String(row.id),
				title: String(row.title),
				description: String(row.description),
				savedAt: String(row.saved_at),
				placeholders: placeholdersOf(images),
				creatives: creativesOf(images),
				folder,
				brand,
				brandName: brand === undefined ? undefined : names.get(brand),
			};
		});
		return { designs };
	},

	getDesign: ({ id }) => readDesign(id),

	saveDesign: async ({ id, title, description, ...content }) => {
		await checkContent(content);
		if (content.folder !== undefined) {
			content.folder = content.folder.trim();
			if (!content.folder)
				throw new HttpError(400, "A folder name cannot be blank");
		}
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
		const riv =
			bytes.length >= 4 && bytes.subarray(0, 4).toString("utf8") === "RIVE";
		if ((mediaType === "application/rive") !== riv)
			throw new HttpError(
				400,
				mediaType === "application/rive"
					? "A Rive file must start with RIVE"
					: "An image file cannot be a Rive file",
			);
		const id = createHash("sha256").update(bytes).digest("hex");
		insertImage.run(id, mediaType, bytes);
		return { id };
	},

	getImage: ({ id }) => readImage(id),
	getRiveArtboards: ({ id }) => {
		const row = selectImage.get(id);
		if (!row) throw new HttpError(404, "Rive file not found");
		if (row.media_type !== "application/rive")
			throw new HttpError(400, `File ${id} is not a Rive file`);
		return riveArtboards(readImage(id).data);
	},
	searchIcons,
	getIcon: async (request) => ({ svg: await iconSvg(request) }),

	listBrands,
	saveBrand: (brand) => {
		if (brand.logo !== undefined) checkLogo(brand.logo);
		return saveBrand(brand);
	},
	deleteBrand: ({ id }) => {
		deleteBrand(id);
		removeBrandFromDesigns.run(id);
		return { id };
	},
	getPalette,
	savePalette,
	getTypeStyles,
	saveTypeStyles,
	listFonts,
	getFont,
	generateImages: (request) =>
		generate(readDesign(request.id), request, readImage),
	generateVideo: (request) =>
		generateVideo(readDesign(request.id), request, readImage),
};
