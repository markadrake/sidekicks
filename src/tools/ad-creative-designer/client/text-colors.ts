import type { TextLayer } from "./api.js";
import { button, find, shadow } from "./element.js";
import { activeStop, gradientOf } from "./gradient.js";
import type { GradientEditor } from "./gradient-editor.js";
import "./gradient-editor.js";
import { colorRange, type TextPart } from "./text-parts.js";

type Kind = TextPart["fill"]["kind"];
type Range = { start: number; end: number };

const kinds: Record<Kind, string> = {
	solid: "Solid",
	linear: "Linear",
	radial: "Radial",
};
const firstColor = "#b9a3f5";
const lastColor = "#e3a6d8";

export class TextColors extends HTMLElement {
	#root = shadow(
		this,
		"text-colors.css",
		`<p></p><nav aria-label="Color of the selected words"></nav>
		<label>Color of these words<input type="color"></label>
		<gradient-editor></gradient-editor>`,
	);
	#color = find<HTMLInputElement>(this.#root, "input");
	#editor = find<GradientEditor>(this.#root, "gradient-editor");
	#choices = new Map<Kind | "clear", HTMLButtonElement>();
	#layer: TextLayer | undefined;
	#range: Range | undefined;

	constructor() {
		super();
		for (const kind of ["solid", "linear", "radial"] as const)
			this.#choose(kind, kinds[kind], () => this.#paint(this.#make(kind)));
		this.#choose("clear", "Clear", () => this.#paint());
		this.#color.addEventListener("input", () =>
			this.#paint({ kind: "solid", color: this.#color.value }),
		);
		this.#editor.addEventListener("edit", () => this.#edited());
	}

	watch(text: HTMLTextAreaElement): void {
		for (const type of ["select", "keyup", "pointerup", "input"])
			text.addEventListener(type, () => {
				const { selectionStart: start, selectionEnd: end, value } = text;
				this.#range =
					start === end
						? this.#layer?.parts?.find(
								(part) => part.start <= start && start <= part.end,
							)
						: trimmed(value, start, end);
				this.#draw();
			});
	}

	show(layer: TextLayer): void {
		this.#layer = layer;
		this.#draw();
	}

	pick(color: string): boolean {
		const { text = "" } = this.#layer ?? {};
		const range = this.#range;
		if (!range || range.end - range.start >= text.trim().length) return false;
		const fill = this.#part()?.fill;
		if (!fill || fill.kind === "solid") this.#paint({ kind: "solid", color });
		else {
			activeStop(fill).color = color;
			this.#edited();
		}
		return true;
	}

	#choose(name: Kind | "clear", label: string, apply: () => void): void {
		const choice = button(label, `${label} color for these words`, apply);
		for (const type of ["pointerdown", "mousedown"])
			choice.addEventListener(type, (event) => event.preventDefault());
		this.#choices.set(name, choice);
		find(this.#root, "nav").append(choice);
	}

	#part(): TextPart | undefined {
		const range = this.#range;
		return (
			range &&
			this.#layer?.parts?.find(
				({ start, end }) => start <= range.start && end >= range.end,
			)
		);
	}

	#make(kind: Kind): TextPart["fill"] {
		const now = this.#part()?.fill;
		if (now?.kind === kind) return now;
		if (kind === "solid")
			return {
				kind,
				color: now && now.kind !== "solid" ? activeStop(now).color : firstColor,
			};
		if (now && now.kind !== "solid") return gradientOf(kind, now.stops);
		return gradientOf(kind, [
			{ color: now?.color ?? firstColor, opacity: 1, position: 0 },
			{ color: lastColor, opacity: 1, position: 100 },
		]);
	}

	#paint(fill?: TextPart["fill"]): void {
		const layer = this.#layer;
		if (!layer || !this.#range) return;
		const { start, end } = this.#range;
		const parts = colorRange(layer.parts, start, end, fill);
		if (parts.length) layer.parts = parts;
		else delete layer.parts;
		this.#range = { start, end };
		this.#edited();
	}

	#edited(): void {
		this.#draw();
		this.dispatchEvent(new CustomEvent("edit"));
	}

	#draw(): void {
		const { text = "" } = this.#layer ?? {};
		const range = this.#range;
		const fill = this.#part()?.fill;
		find(this.#root, "p").textContent = range
			? `Selected: “${text.slice(range.start, range.end)}”`
			: "Select words in the text above to color them.";
		find(this.#root, "nav").hidden = !range;
		for (const [name, choice] of this.#choices)
			if (name === "clear") choice.disabled = !fill;
			else choice.ariaPressed = String(fill?.kind === name);
		find(this.#root, "label").hidden = fill?.kind !== "solid";
		this.#editor.hidden = !fill || fill.kind === "solid";
		if (fill?.kind === "solid") this.#color.value = fill.color;
		else if (fill) this.#editor.show(fill, { width: 100, height: 100 });
	}
}

function trimmed(text: string, from: number, to: number): Range | undefined {
	const words = text.slice(from, to);
	const start = from + words.length - words.trimStart().length;
	const end = from + words.trimEnd().length;
	return start < end ? { start, end } : undefined;
}

customElements.define("text-colors", TextColors);
