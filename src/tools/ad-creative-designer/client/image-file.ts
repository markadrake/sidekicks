import type { ImageFile } from "./api.js";

export const imageTypes = "image/png,image/jpeg,image/webp,image/svg+xml";

export function readAsDataUrl(file: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

export function toImageFile(source: string): ImageFile {
	const [head, data] = source.split(",") as [string, string];
	return {
		mediaType: head.slice(5, head.indexOf(";")) as ImageFile["mediaType"],
		data,
	};
}

export const toSource = ({ mediaType, data }: ImageFile) =>
	`data:${mediaType};base64,${data}`;

export async function readImageSource(file: File): Promise<string> {
	if (!imageTypes.split(",").includes(file.type))
		throw new Error("Use a PNG, JPEG, WebP or SVG image");
	const source = await readAsDataUrl(file);
	const picture = new Image();
	picture.src = source;
	await picture.decode().catch(() => {
		throw new Error(`${file.name} could not be read as an image`);
	});
	return source;
}
