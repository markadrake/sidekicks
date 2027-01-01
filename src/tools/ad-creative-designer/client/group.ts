import type { components } from "../generated/api.js";

type Schemas = components["schemas"];
export type GroupLayer = Schemas["GroupLayer"];
export type ChildGroup = Schemas["ChildGroupLayer"];
export type ChildItem = GroupLayer["children"][number];
export type ChildLeaf = Exclude<ChildItem, ChildGroup>;
export type Item = Schemas["Image"]["layers"][number] | ChildItem;
export type Group = GroupLayer | ChildGroup;
export type Box = { x: number; y: number; width: number; height: number };
export type Placed = Box & { shown: boolean };

export const isGroup = <Found extends Item>(
	item: Found,
): item is Extract<Found, Group> => item.kind === "group";

export const everyLayer = (layers: readonly Item[]): Item[] =>
	layers.flatMap((item) =>
		isGroup(item) ? [item, ...everyLayer(item.children)] : [item],
	);

export const leavesOf = (layers: readonly Item[]) =>
	everyLayer(layers).filter(
		(item): item is Exclude<Item, Group> => !isGroup(item),
	);

export const parentOf = (
	layers: readonly Item[],
	id: string,
): Group | undefined =>
	everyLayer(layers)
		.filter(isGroup)
		.find((group) => group.children.some((child) => child.id === id));

export const takesRoom = (item: Item): boolean =>
	!item.hidden &&
	(isGroup(item)
		? item.children.some(takesRoom)
		: item.kind !== "text" || item.text.trim() !== "");

const shares = { start: 0, center: 0.5, end: 1 } as const;

type HeightOf = (id: string) => number;

const sum = (values: number[]) =>
	values.reduce((total, value) => total + value, 0);

function heightIn(
	item: ChildItem,
	width: number,
	leafHeight: HeightOf,
): number {
	return isGroup(item)
		? groupHeight(item, width, leafHeight)
		: leafHeight(item.id);
}

export function groupHeight(
	group: Group,
	width: number,
	leafHeight: HeightOf,
): number {
	const heights = group.children
		.filter(takesRoom)
		.map((child) => heightIn(child, child.width ?? width, leafHeight));
	if (!heights.length) return 0;
	return group.direction === "vertical"
		? sum(heights) + group.gap * (heights.length - 1)
		: Math.max(...heights);
}

export function placeGroup(
	group: Group,
	frame: { x: number; y: number; width: number },
	leafHeight: HeightOf,
	boxes: Map<string, Placed>,
	shown = takesRoom(group),
): void {
	const { x, y, width } = frame;
	const height = groupHeight(group, width, leafHeight);
	boxes.set(group.id, { x, y, width, height, shown });
	const isVertical = group.direction === "vertical";
	const share = shares[group.align];
	let end = 0;
	let isFirst = true;
	for (const child of group.children) {
		const size = {
			width: child.width ?? width,
			height: heightIn(child, child.width ?? width, leafHeight),
		};
		const takes = takesRoom(child);
		const at = takes && !isFirst ? end + group.gap : end;
		const box = {
			x: x + (isVertical ? (width - size.width) * share : at),
			y: y + (isVertical ? at : (height - size.height) * share),
			...size,
		};
		if (isGroup(child))
			placeGroup(child, box, leafHeight, boxes, shown && takes);
		else boxes.set(child.id, { ...box, shown: shown && takes });
		if (!takes) continue;
		end = at + (isVertical ? size.height : size.width);
		isFirst = false;
	}
}

export function leafWidths(group: Group, width: number): [ChildLeaf, number][] {
	return group.children.flatMap((child): [ChildLeaf, number][] =>
		isGroup(child)
			? leafWidths(child, child.width ?? width)
			: [[child, child.width ?? width]],
	);
}
