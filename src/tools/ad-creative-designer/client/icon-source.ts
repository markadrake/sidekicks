import type { IconLayer } from "./api.js";

export const iconKey = ({
	source,
	name,
	variant = "default",
}: Pick<IconLayer, "source" | "name" | "variant">): string =>
	`icon:${source}/${name}/${variant}`;

export const usesColor = (svg: string): boolean => /currentColor/i.test(svg);

export function iconUrl(
	svg: string,
	color?: string,
	strokeWidth?: number,
): string {
	const stroked =
		strokeWidth === undefined
			? svg
			: svg.replace(/(<svg\b[^>]*\sstroke-width=")[^"]*/, `$1${strokeWidth}`);
	const painted = color
		? stroked.replace(/<svg\b(?![^>]*\scolor\s*=)/, `<svg color="${color}"`)
		: stroked;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(painted)}`;
}
