import { glob, readFile, writeFile } from "node:fs/promises";
import ts from "typescript";

type Range = { pos: number; end: number };

function inTypeScript(text: string): Range[] {
	const source = ts.createSourceFile("file.ts", text, ts.ScriptTarget.Latest);
	const found = new Map<number, Range>();
	const collect = (ranges: ts.CommentRange[] = []) => {
		for (const { pos, end } of ranges) found.set(pos, { pos, end });
	};
	const visit = (node: ts.Node): void => {
		collect(ts.getLeadingCommentRanges(text, node.getFullStart()));
		collect(ts.getTrailingCommentRanges(text, node.getEnd()));
		node.getChildren(source).forEach(visit);
	};
	visit(source);
	return [...found.values()];
}

const matching =
	(pattern: RegExp) =>
	(text: string): Range[] =>
		[...text.matchAll(pattern)]
			.filter((match) => match.groups?.comment)
			.map((match) => ({
				pos: match.index,
				end: match.index + match[0].length,
			}));

const finders: Record<string, (text: string) => Range[]> = {
	ts: inTypeScript,
	css: matching(
		/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?<comment>\/\*[\s\S]*?\*\/)/g,
	),
	html: matching(/(?<comment><!--[\s\S]*?-->)/g),
};

function remove(text: string, ranges: Range[]): string {
	for (const { pos, end } of ranges.toSorted((a, b) => b.pos - a.pos)) {
		const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
		const lineBreak = text.indexOf("\n", end);
		const lineEnd = lineBreak === -1 ? text.length : lineBreak;
		const before = text.slice(lineStart, pos);
		const after = text.slice(end, lineEnd);
		if (after.trim() !== "") text = text.slice(0, pos) + text.slice(end);
		else if (before.trim() !== "")
			text = text.slice(0, lineStart) + before.trimEnd() + text.slice(lineEnd);
		else
			text =
				text.slice(0, lineStart) +
				text.slice(lineBreak === -1 ? text.length : lineBreak + 1);
	}
	return text.trimStart();
}

const root = new URL("../../", import.meta.url);
let count = 0;

for await (const file of glob("{src,.scripts,.checks}/**/*.{ts,css,html}", {
	cwd: root,
	exclude: ["**/generated/**"],
})) {
	const url = new URL(file, root);
	const text = await readFile(url, "utf8");
	const ranges = finders[file.split(".").at(-1) ?? ""]?.(text) ?? [];
	if (ranges.length === 0) continue;
	count += ranges.length;
	await writeFile(url, remove(text, ranges));
}

if (count > 0) console.log(`Removed ${count} comments.`);
