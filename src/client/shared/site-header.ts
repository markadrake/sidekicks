class SiteHeader extends HTMLElement {
	constructor() {
		super();
		const root = this.attachShadow({ mode: "open" });
		const style = document.createElement("link");
		style.rel = "stylesheet";
		style.href = new URL("./site-header.css", import.meta.url).href;
		const header = document.createElement("header");
		header.appendChild(document.createElement("p")).textContent = "sidekicks";
		root.append(style, header);
	}
}

customElements.define("site-header", SiteHeader);
