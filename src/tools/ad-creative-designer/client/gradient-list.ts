import type { DesignImage, Gradient } from "./api.js";
import { button, find, shadow } from "./element.js";
import { gradientControls, gradientOf } from "./gradient-controls.js";

const presets: Record<Gradient["kind"], () => Gradient> = {
	linear: () =>
		gradientOf("linear", [
			{ color: "#0b6e4f", opacity: 1, position: 0 },
			{ color: "#102040", opacity: 1, position: 100 },
		]),
	radial: () =>
		gradientOf("radial", [
			{ color: "#f4b342", opacity: 1, position: 0 },
			{ color: "#f4b342", opacity: 0, position: 100 },
		]),
};

export class GradientList extends HTMLElement {
	#root = shadow(this, "gradient-list.css", "<menu></menu><section></section>");
	#image: DesignImage | undefined;

	constructor() {
		super();
		for (const kind of ["linear", "radial"] as const) {
			const item = document.createElement("li");
			item.append(
				button(`Add ${kind}`, `Add ${kind} gradient`, () =>
					this.#change((gradients) => gradients.push(presets[kind]())),
				),
			);
			find(this.#root, "menu").append(item);
		}
	}

	show(image: DesignImage): void {
		if (image === this.#image) return;
		this.#image = image;
		this.#build();
	}

	#change(action: (gradients: Gradient[]) => void): void {
		if (!this.#image) return;
		this.#image.gradients ??= [];
		action(this.#image.gradients);
		this.#build();
		this.#edited();
	}

	#edited(): void {
		this.dispatchEvent(new CustomEvent("edit"));
	}

	#build(): void {
		const gradients = this.#image?.gradients ?? [];
		find(this.#root, "section").replaceChildren(
			...gradients
				.map((gradient, index) =>
					this.#card(gradient, index, index === gradients.length - 1),
				)
				.reverse(),
		);
	}

	#card(gradient: Gradient, index: number, isTop: boolean): HTMLElement {
		const name = gradient.kind === "linear" ? "Linear" : "Radial";
		const swap = (to: number) => () =>
			this.#change((all) => all.splice(to, 0, ...all.splice(index, 1)));
		const forward = button("↑", `Bring ${name} forward`, swap(index + 1));
		forward.disabled = isTop;
		const backward = button("↓", `Send ${name} backward`, swap(index - 1));
		backward.disabled = index === 0;
		const heading = document.createElement("h2");
		heading.textContent = name;
		const header = document.createElement("header");
		header.append(
			heading,
			forward,
			backward,
			button("✕", `Remove ${name}`, () =>
				this.#change((all) => all.splice(index, 1)),
			),
		);

		const card = document.createElement("article");
		card.append(
			header,
			...gradientControls(
				gradient,
				name,
				() => this.#edited(),
				(action) => this.#change(action),
			),
		);
		return card;
	}
}

customElements.define("gradient-list", GradientList);
