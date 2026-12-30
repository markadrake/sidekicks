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

export function find<Type extends HTMLElement = HTMLElement>(
	root: ShadowRoot | HTMLElement,
	selector: string,
): Type {
	const element = root.querySelector<Type>(selector);
	if (!element) throw new Error(`${selector} is missing`);
	return element;
}
