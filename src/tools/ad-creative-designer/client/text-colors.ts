import type { TextLayer } from "./api.js";
import { button, find, shadow } from "./element.js";
import { activeStop, gradientOf } from "./gradient.js";
import type { GradientEditor } from "./gradient-editor.js";
import "./gradient-editor.js";
import type { WordBox } from "./render.js";
import {
	colorRange,
	everyIn,
	storedBold,
	styleRange,
	type TextPart,
	weightOf,
} from "./text-parts.js";

type Fill = NonNullable<TextPart["fill"]>;
type Kind = Fill["kind"];
type Style = "bold" | "italic" | "underline";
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
		`<p></p>
		<div popover="manual">
			<nav aria-label="Color of the selected words"></nav>
			<nav aria-label="Style of the selected words"></nav>
		</div>
		<label>Color of these words<input type="color"></label>
		<gradient-editor></gradient-editor>`,
	);
	#menu = find(this.#root, "div");
	#color = find<HTMLInputElement>(this.#root, "input");
	#editor = find<GradientEditor>(this.#root, "gradient-editor");
	#choices = new Map<Kind | "clear", HTMLButtonElement>();
	#styles = new Map<Style, HTMLButtonElement>();
	#layer: TextLayer | undefined;
	#range: Range | undefined;
	#chosen: Range | undefined;
	#readBox: (() => WordBox | undefined) | undefined;
	#watching = false;
	#track = (): void => this.#place();

	constructor() {
		super();
		for (const kind of ["solid", "linear", "radial"] as const)
			this.#choose(kind, kinds[kind], () => this.#paint(this.#make(kind)));
		this.#choose("clear", "Clear", () => this.#paint());
		const styles = find(
			this.#root,
			"nav[aria-label='Style of the selected words']",
		);
		for (const [name, label] of [
			["bold", "Bold"],
			["italic", "Italic"],
			["underline", "Underline"],
		] as const) {
			const choice = button(label, `${label} for these words`, () =>
				this.#style(name),
			);
			this.#hold(choice);
			this.#styles.set(name, choice);
			styles.append(choice);
		}
		this.#color.addEventListener("input", () =>
			this.#paint({ kind: "solid", color: this.#color.value }),
		);
		this.#editor.addEventListener("edit", () => this.#edited());
		this.#menu.addEventListener("pointerdown", (event) =>
			event.preventDefault(),
		);
	}

	disconnectedCallback(): void {
		this.#watchScroll(false);
		if (this.#menu.matches(":popover-open")) this.#menu.hidePopover();
	}

	watch(text: HTMLTextAreaElement): void {
		const report = () => {
			const { selectionStart: start, selectionEnd: end } = text;
			if (start === null || end === null) return;
			this.mark(start, end, () => boxOf(text));
		};
		for (const type of ["select", "keyup", "pointerup", "input"])
			text.addEventListener(type, report);
	}

	mark(start: number, end: number, readBox?: () => WordBox | undefined): void {
		const value = this.#layer?.text ?? "";
		this.#chosen = start === end ? undefined : trimmed(value, start, end);
		this.#range =
			this.#chosen ??
			this.#layer?.parts?.find(
				(part) => part.start <= start && start <= part.end,
			);
		this.#readBox = this.#chosen ? readBox : undefined;
		this.#draw();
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

	#hold(choice: HTMLButtonElement): void {
		for (const type of ["pointerdown", "mousedown"])
			choice.addEventListener(type, (event) => event.preventDefault());
	}

	#choose(name: Kind | "clear", label: string, apply: () => void): void {
		const choice = button(label, `${label} color for these words`, apply);
		this.#hold(choice);
		this.#choices.set(name, choice);
		find(this.#root, "nav[aria-label='Color of the selected words']").append(
			choice,
		);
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

	#make(kind: Kind): Fill {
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

	#paint(fill?: Fill): void {
		const layer = this.#layer;
		if (!layer || !this.#range) return;
		const { start, end } = this.#range;
		const parts = colorRange(layer.parts, start, end, fill);
		if (parts.length) layer.parts = parts;
		else delete layer.parts;
		this.#range = { start, end };
		this.#edited();
	}

	#style(name: Style): void {
		const layer = this.#layer;
		const range = this.#range;
		if (!layer || !range) return;
		const { start, end } = range;
		const on =
			name === "bold"
				? everyIn(
						layer.parts,
						start,
						end,
						(part) => weightOf(part, layer.weight) === 700,
					)
				: everyIn(layer.parts, start, end, (part) => part?.[name] === true);
		const parts = styleRange(layer.parts, start, end, (mark) => {
			const next = { ...mark };
			if (name === "bold") {
				const bold = storedBold(layer.weight, on ? 400 : 700);
				if (bold === undefined) delete next.bold;
				else next.bold = bold;
			} else if (on) delete next[name];
			else next[name] = true;
			return next;
		});
		if (parts.length) layer.parts = parts;
		else delete layer.parts;
		this.#range = { start, end };
		this.#edited();
	}

	#edited(): void {
		this.#draw();
		this.dispatchEvent(new CustomEvent("edit"));
	}

	#watchScroll(on: boolean): void {
		if (on === this.#watching) return;
		this.#watching = on;
		const method = on ? "addEventListener" : "removeEventListener";
		window[method]("scroll", this.#track, true);
		window[method]("resize", this.#track);
	}

	#place(): void {
		const box = this.#chosen ? this.#readBox?.() : undefined;
		if (!box) {
			this.#watchScroll(false);
			if (this.#menu.matches(":popover-open")) this.#menu.hidePopover();
			return;
		}
		if (!this.#menu.matches(":popover-open")) {
			this.#menu.style.visibility = "hidden";
			this.#menu.showPopover();
		}
		const { width, height } = this.#menu.getBoundingClientRect();
		const edge = 8;
		const gap = 6;
		let top = box.top - height - gap;
		if (top < edge) top = box.top + box.height + gap;
		let left = box.left + box.width / 2 - width / 2;
		left = Math.max(edge, Math.min(left, innerWidth - width - edge));
		top = Math.max(edge, Math.min(top, innerHeight - height - edge));
		this.#menu.style.left = `${left}px`;
		this.#menu.style.top = `${top}px`;
		this.#menu.style.visibility = "visible";
		this.#watchScroll(true);
	}

	#draw(): void {
		const { text = "" } = this.#layer ?? {};
		const range = this.#range;
		const fill = this.#part()?.fill;
		find(this.#root, "p").textContent = range
			? `Selected: “${text.slice(range.start, range.end)}”`
			: "Select words to style them.";
		for (const [name, choice] of this.#choices)
			if (name === "clear") choice.disabled = !fill;
			else choice.ariaPressed = String(fill?.kind === name);
		const layer = this.#layer;
		for (const [name, choice] of this.#styles)
			choice.ariaPressed = String(
				Boolean(
					range &&
						layer &&
						(name === "bold"
							? everyIn(
									layer.parts,
									range.start,
									range.end,
									(part) => weightOf(part, layer.weight) === 700,
								)
							: everyIn(
									layer.parts,
									range.start,
									range.end,
									(part) => part?.[name] === true,
								)),
				),
			);
		find(this.#root, "label").hidden = fill?.kind !== "solid";
		this.#editor.hidden = !fill || fill.kind === "solid";
		if (fill?.kind === "solid") this.#color.value = fill.color;
		else if (fill) this.#editor.show(fill, { width: 100, height: 100 });
		this.#place();
	}
}

function boxOf(text: HTMLTextAreaElement): WordBox | undefined {
	const { selectionStart: start, selectionEnd: end, value } = text;
	if (start === null || end === null || start === end) return;
	const style = getComputedStyle(text);
	const mirror = document.createElement("div");
	const mark = document.createElement("span");
	mirror.style.position = "fixed";
	mirror.style.left = "0";
	mirror.style.top = "0";
	mirror.style.visibility = "hidden";
	mirror.style.overflow = "hidden";
	mirror.style.whiteSpace = "pre-wrap";
	mirror.style.overflowWrap = "break-word";
	mirror.style.border = "0";
	mirror.style.boxSizing = "border-box";
	mirror.style.width = `${text.clientWidth}px`;
	mirror.style.font = style.font;
	mirror.style.letterSpacing = style.letterSpacing;
	mirror.style.wordSpacing = style.wordSpacing;
	mirror.style.lineHeight = style.lineHeight;
	mirror.style.padding = style.padding;
	mirror.style.tabSize = style.tabSize;
	mirror.style.textIndent = style.textIndent;
	mirror.style.textTransform = style.textTransform;
	mark.textContent = value.slice(start, end);
	mirror.append(
		document.createTextNode(value.slice(0, start)),
		mark,
		document.createTextNode(value.slice(end)),
	);
	document.body.append(mirror);
	const line = [...mark.getClientRects()].find(
		(rect) => rect.width > 0 || rect.height > 0,
	);
	const mirrorBox = mirror.getBoundingClientRect();
	mirror.remove();
	if (!line) return;
	const field = text.getBoundingClientRect();
	const left =
		field.left +
		text.clientLeft +
		(line.left - mirrorBox.left) -
		text.scrollLeft;
	const top =
		field.top + text.clientTop + (line.top - mirrorBox.top) - text.scrollTop;
	const visibleLeft = Math.max(left, field.left);
	const visibleTop = Math.max(top, field.top);
	const visibleRight = Math.min(left + line.width, field.right);
	const visibleBottom = Math.min(top + line.height, field.bottom);
	if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;
	return {
		left: visibleLeft,
		top: visibleTop,
		width: visibleRight - visibleLeft,
		height: visibleBottom - visibleTop,
	};
}

function trimmed(text: string, from: number, to: number): Range | undefined {
	const words = text.slice(from, to);
	const start = from + words.length - words.trimStart().length;
	const end = from + words.trimEnd().length;
	return start < end ? { start, end } : undefined;
}

customElements.define("text-colors", TextColors);
