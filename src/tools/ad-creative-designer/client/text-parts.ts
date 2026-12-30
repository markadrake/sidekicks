import type { components } from "../generated/api.js";

export type TextPart = components["schemas"]["TextPart"];
type Parts = TextPart[] | undefined;

const inOrder = (parts: TextPart[]) =>
	parts
		.filter(({ start, end }) => start < end)
		.sort((a, b) => a.start - b.start);

export function colorRange(
	parts: Parts,
	start: number,
	end: number,
	fill?: TextPart["fill"],
): TextPart[] {
	const kept = (parts ?? []).flatMap((part) => [
		{ ...part, end: Math.min(part.end, start) },
		{
			start: Math.max(part.start, end),
			end: part.end,
			fill: part.start >= end ? part.fill : structuredClone(part.fill),
		},
	]);
	return inOrder(fill ? [...kept, { start, end, fill }] : kept);
}

export function followEdit(
	parts: Parts,
	before: string,
	after: string,
): TextPart[] {
	const shorter = Math.min(before.length, after.length);
	let from = 0;
	while (from < shorter && before[from] === after[from]) from++;
	let same = 0;
	while (
		same < shorter - from &&
		before[before.length - 1 - same] === after[after.length - 1 - same]
	)
		same++;
	const to = before.length - same;
	const added = after.length - same;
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

export function splitText(
	text: string,
	parts: Parts,
): { text: string; fill?: TextPart["fill"] }[] {
	const pieces: { text: string; fill?: TextPart["fill"] }[] = [];
	let at = 0;
	for (const { start, end, fill } of inOrder([...(parts ?? [])])) {
		const first = Math.max(at, start);
		if (first >= Math.min(end, text.length)) continue;
		if (first > at) pieces.push({ text: text.slice(at, first) });
		at = Math.min(end, text.length);
		pieces.push({ text: text.slice(first, at), fill });
	}
	if (at < text.length) pieces.push({ text: text.slice(at) });
	return pieces;
}
