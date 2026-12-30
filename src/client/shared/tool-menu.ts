import { icons } from "./generated/icons.js";

const items = [
	{ label: "Home", href: "/", icon: icons.house },
	{
		label: "Social media image post",
		href: "/social-image-post/",
		icon: icons.image,
	},
];

const svgNamespace = "http://www.w3.org/2000/svg";

function drawIcon(shapes: (typeof items)[number]["icon"]): SVGSVGElement {
	const svg = document.createElementNS(svgNamespace, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	for (const [tag, attributes] of shapes) {
		const shape = document.createElementNS(svgNamespace, tag);
		for (const [name, value] of Object.entries(attributes))
			shape.setAttribute(name, String(value));
		svg.append(shape);
	}
	return svg;
}

class ToolMenu extends HTMLElement {
	constructor() {
		super();
		const root = this.attachShadow({ mode: "open" });
		const style = document.createElement("link");
		style.rel = "stylesheet";
		style.href = new URL("./tool-menu.css", import.meta.url).href;
		const nav = document.createElement("nav");
		nav.ariaLabel = "Tools";
		const list = nav.appendChild(document.createElement("ul"));
		for (const { label, href, icon } of items) {
			const link = document.createElement("a");
			link.href = href;
			link.ariaLabel = label;
			if (location.pathname === href) link.ariaCurrent = "page";
			link.append(drawIcon(icon));
			list.appendChild(document.createElement("li")).append(link);
		}
		root.append(style, nav);
	}
}

customElements.define("tool-menu", ToolMenu);
