import { platforms } from "./platforms.js";

const xmlns = "http://www.w3.org/2000/svg";
const xhtml = "http://www.w3.org/1999/xhtml";
const edge = Math.max(
	...Object.values(platforms).flatMap((platform) =>
		Object.values(platform.sizes).flatMap((size) =>
			size ? [size.width, size.height] : [],
		),
	),
);

const units: Record<string, number> = {
	px: 1,
	in: 96,
	cm: 96 / 2.54,
	mm: 96 / 25.4,
	pt: 96 / 72,
	pc: 16,
};

function unwrap(text: string): string {
	const body = text
		.replace(/^\uFEFF/, "")
		.replaceAll("\r\n", "\n")
		.trim();
	const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(body);
	return (fenced?.[1] ?? body).trim();
}

function quoteViewBox(markup: string): string {
	return markup.replace(
		/\b(viewBox)\s*=\s*([0-9.+-]+(?:[\s,]+[0-9.+-]+)+)/gi,
		(_, name, value: string) =>
			`${name}="${value.trim().replace(/[\s,]+/g, " ")}"`,
	);
}

function lengthOf(value: string | undefined): number | undefined {
	if (!value) return;
	const found = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|in|cm|mm|pt|pc)?$/.exec(
		value.trim(),
	);
	if (!found?.[1]) return;
	const amount = Number(found[1]);
	if (!Number.isFinite(amount) || amount <= 0) return;
	return amount * units[found[2] ?? "px"];
}

function viewBoxOf(
	value: string | null,
): { width: number; height: number } | undefined {
	if (!value) return;
	const parts = value
		.trim()
		.split(/[\s,]+/)
		.map((part) => Number(part));
	const width = parts[2];
	const height = parts[3];
	if (parts.length !== 4 || width === undefined || height === undefined) return;
	if (![parts[0], parts[1], width, height].every(Number.isFinite)) return;
	if (width <= 0 || height <= 0) return;
	return { width, height };
}

function broken(doc: Document): boolean {
	return [...doc.getElementsByTagNameNS(xhtml, "parsererror")].length > 0;
}

function onlySvg(doc: Document): Element | undefined {
	const nodes = [...doc.body.childNodes].filter(
		(node) => node.nodeType !== Node.TEXT_NODE || node.textContent?.trim(),
	);
	const only = nodes[0];
	if (
		nodes.length === 1 &&
		only instanceof Element &&
		only.localName.toLowerCase() === "svg"
	)
		return only;
}

function parsed(source: string): Element | undefined {
	const markup = quoteViewBox(source);
	const xml = new DOMParser().parseFromString(markup, "image/svg+xml");
	const root = xml.documentElement;
	if (!broken(xml) && root.localName.toLowerCase() === "svg") return root;
	if (!broken(xml)) return;
	return onlySvg(new DOMParser().parseFromString(markup, "text/html"));
}

function fit(root: Element): void {
	const raw = root.getAttribute("viewBox");
	const box = viewBoxOf(raw);
	const width = lengthOf(root.getAttribute("width") ?? undefined);
	const height = lengthOf(root.getAttribute("height") ?? undefined);
	const ratio = box
		? box.width / box.height
		: width && height
			? width / height
			: 1;
	let across = ratio >= 1 ? edge : Math.max(1, Math.round(edge * ratio));
	let down = ratio >= 1 ? Math.max(1, Math.round(edge / ratio)) : edge;
	if (
		width &&
		height &&
		Math.max(width, height) > edge &&
		Math.abs(width / height - ratio) < 0.001
	) {
		across = Math.round(width);
		down = Math.round(height);
	}
	if (root.namespaceURI !== xmlns && root.getAttribute("xmlns") !== xmlns)
		root.setAttribute("xmlns", xmlns);
	if (!box) root.removeAttribute("viewBox");
	else if (raw?.includes(","))
		root.setAttribute("viewBox", raw.trim().replace(/[\s,]+/g, " "));
	if (!box && width && height)
		root.setAttribute("viewBox", `0 0 ${width} ${height}`);
	root.setAttribute("width", String(across));
	root.setAttribute("height", String(down));
}

function paired(markup: string): string {
	const match = /^<([^\s!/][^>\s/]*)([^>]*)\/>$/.exec(markup.trim());
	if (!match?.[1]) return markup;
	return `<${match[1]}${match[2]}></${match[1]}>`;
}

function fileName(root: Element): string {
	const title = [...root.querySelectorAll("*")].find(
		(element) => element.localName.toLowerCase() === "title",
	)?.textContent;
	const raw = (title ?? root.getAttribute("aria-label") ?? "image").trim();
	const base =
		raw
			.normalize("NFKD")
			.replace(/\p{Mark}/gu, "")
			.replace(/[^\p{Letter}\p{Number}]+/gu, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 60) || "image";
	return `${base}.svg`;
}

export function svgFile(text: string): File | undefined {
	const source = unwrap(text).trim();
	if (!source) return;
	const root = parsed(source);
	if (!root) {
		if (/^<svg\b/i.test(source) && !source.includes(">"))
			return new File([source], "image.svg", { type: "image/svg+xml" });
		return;
	}
	fit(root);
	return new File(
		[paired(new XMLSerializer().serializeToString(root))],
		fileName(root),
		{ type: "image/svg+xml" },
	);
}
