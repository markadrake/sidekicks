import type { components } from "../generated/api.js";

export type TextPart = components["schemas"]["TextPart"];
export type TextMark = Pick<TextPart, "fill" | "bold" | "italic" | "underline">;
type Parts = TextPart[] | undefined;

const inOrder = (parts: TextPart[]) =>
	parts
		.filter(({ start, end }) => start < end)
		.sort((a, b) => a.start - b.start);

const markOf = (part?: TextPart): TextMark => {
	const mark: TextMark = {};
	if (part?.fill) mark.fill = part.fill;
	if (part?.bold !== undefined) mark.bold = part.bold;
	if (part?.italic) mark.italic = true;
	if (part?.underline) mark.underline = true;
	return mark;
};

const kept = (mark: TextMark): TextMark => {
	const next: TextMark = {};
	if (mark.fill) next.fill = mark.fill;
	if (mark.bold === true || mark.bold === false) next.bold = mark.bold;
	if (mark.italic) next.italic = true;
	if (mark.underline) next.underline = true;
	return next;
};

const blank = (mark: TextMark) =>
	mark.fill === undefined &&
	mark.bold === undefined &&
	mark.italic === undefined &&
	mark.underline === undefined;

const same = (left: TextMark, right: TextMark) =>
	JSON.stringify(left) === JSON.stringify(right);

export function weightOf(part: TextPart | undefined, weight: number): number {
	if (part?.bold === true) return 700;
	if (part?.bold === false) return 400;
	return weight;
}

export function storedBold(
	weight: number,
	drawn: 400 | 700,
): boolean | undefined {
	if (drawn === 700) return weight === 700 ? undefined : true;
	return weight === 400 ? undefined : false;
}

export function everyIn(
	parts: Parts,
	start: number,
	end: number,
	holds: (part: TextPart | undefined) => boolean,
): boolean {
	if (start >= end) return false;
	let at = start;
	for (const part of inOrder([...(parts ?? [])])) {
		if (part.end <= start || part.start >= end) continue;
		const from = Math.max(part.start, start);
		if (from > at && !holds(undefined)) return false;
		if (!holds(part)) return false;
		at = Math.max(at, Math.min(part.end, end));
	}
	return at >= end || holds(undefined);
}

export function styleRange(
	parts: Parts,
	start: number,
	end: number,
	change: (mark: TextMark) => TextMark,
): TextPart[] {
	const cuts = new Set<number>([start, end]);
	for (const part of parts ?? []) {
		cuts.add(part.start);
		cuts.add(part.end);
	}
	const points = [...cuts].sort((left, right) => left - right);
	const segments: TextPart[] = [];
	for (let index = 0; index < points.length - 1; index++) {
		const from = points[index] ?? 0;
		const to = points[index + 1] ?? from;
		if (from >= to) continue;
		const source = [...(parts ?? [])]
			.reverse()
			.find((part) => part.start <= from && part.end >= to);
		const inside = from >= start && to <= end;
		const mark = kept(inside ? change(markOf(source)) : markOf(source));
		if (blank(mark)) continue;
		const reuse =
			source &&
			source.start === from &&
			source.end === to &&
			same(mark, markOf(source));
		const part: TextPart = {
			start: from,
			end: to,
			...mark,
			...(mark.fill
				? { fill: reuse ? source.fill : structuredClone(mark.fill) }
				: {}),
		};
		const previous = segments.at(-1);
		if (previous && previous.end === from && same(markOf(previous), mark))
			previous.end = to;
		else segments.push(part);
	}
	return inOrder(segments);
}

export function colorRange(
	parts: Parts,
	start: number,
	end: number,
	fill?: TextPart["fill"],
): TextPart[] {
	return styleRange(parts, start, end, (mark) =>
		fill ? { ...mark, fill } : { ...mark, fill: undefined },
	);
}

export function followEdit(
	parts: Parts,
	before: string,
	after: string,
): TextPart[] {
	const shorter = Math.min(before.length, after.length);
	let from = 0;
	while (from < shorter && before[from] === after[from]) from++;
	let sameTail = 0;
	while (
		sameTail < shorter - from &&
		before[before.length - 1 - sameTail] === after[after.length - 1 - sameTail]
	)
		sameTail++;
	const to = before.length - sameTail;
	const added = after.length - sameTail;
	const move = (position: number, inside: number) => {
		if (position < from) return position;
		return position >= to ? position + added - to : inside;
	};
	return inOrder(
		(parts ?? []).map((part) => ({
			...part,
			start: part.start === from && to > from ? from : move(part.start, added),
			end: part.end === from && to > from ? from : move(part.end, from),
		})),
	);
}

const anyCase = (words: string) =>
	new RegExp(words.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "giu");

export function followWords(
	parts: Parts,
	before: string,
	after: string,
): TextPart[] {
	let from = 0;
	return inOrder(parts ?? []).flatMap((part) => {
		const words = anyCase(before.slice(part.start, part.end));
		words.lastIndex = from;
		const found = words.exec(after);
		if (!found) return [];
		from = words.lastIndex;
		return [{ ...part, start: found.index, end: from }];
	});
}

export type TextPiece = { text: string } & TextMark;

export function splitText(text: string, parts: Parts): TextPiece[] {
	const pieces: TextPiece[] = [];
	let at = 0;
	for (const part of inOrder([...(parts ?? [])])) {
		const first = Math.max(at, part.start);
		if (first >= Math.min(part.end, text.length)) continue;
		if (first > at) pieces.push({ text: text.slice(at, first) });
		at = Math.min(part.end, text.length);
		pieces.push({ text: text.slice(first, at), ...markOf(part) });
	}
	if (at < text.length) pieces.push({ text: text.slice(at) });
	return pieces;
}
