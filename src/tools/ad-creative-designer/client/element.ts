export function shadow(
	host: HTMLElement,
	stylesheet: string,
	markup: string,
): ShadowRoot {
	const root = host.attachShadow({ mode: "open" });
	root.innerHTML = markup;
	for (const name of [stylesheet, "controls.css"]) {
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = new URL(name, import.meta.url).href;
		root.prepend(link);
	}
	return root;
}

export function button(
	text: string,
	label: string,
	onClick: (event: MouseEvent) => void,
): HTMLButtonElement {
	const element = document.createElement("button");
	element.type = "button";
	element.textContent = text;
	element.ariaLabel = label;
	element.title = label;
	element.addEventListener("click", onClick);
	return element;
}

export function dropdown(
	opener: HTMLButtonElement,
	choices: HTMLButtonElement[],
): HTMLElement {
	const list = document.createElement("div");
	list.popover = "auto";
	list.append(...choices);
	list.addEventListener("click", () => list.hidePopover(), { capture: true });
	list.addEventListener("beforetoggle", () => {
		const { left, bottom } = opener.getBoundingClientRect();
		list.style.left = `${left}px`;
		list.style.top = `${bottom + 4}px`;
	});
	opener.popoverTargetElement = list;
	return list;
}

export function find<Type extends HTMLElement = HTMLElement>(
	root: ShadowRoot | HTMLElement,
	selector: string,
): Type {
	const element = root.querySelector<Type>(selector);
	if (!element) throw new Error(`${selector} is missing`);
	return element;
}

export function icon(path: string): SVGSVGElement {
	const namespace = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(namespace, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const shape = document.createElementNS(namespace, "path");
	shape.setAttribute("d", path);
	svg.append(shape);
	return svg;
}
