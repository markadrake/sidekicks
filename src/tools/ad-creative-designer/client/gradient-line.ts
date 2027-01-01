import type { Gradient } from "./api.js";

export type Point = { x: number; y: number };
export type Box = { width: number; height: number };
export type End = "start" | "end";
export type Line = Record<End, Point>;

const shortest = 10;
const percent = (value: number, size: number) =>
	Math.round((value / size) * 10_000) / 100;

export const angleOf = ({ start, end }: Line): number => {
	const degrees =
		(Math.atan2(end.x - start.x, start.y - end.y) * 180) / Math.PI;
	return (Math.round((degrees + 360) * 10) / 10) % 360;
};

function spanning(angle: number, { width, height }: Box): Line {
	const radians = (angle * Math.PI) / 180;
	const x = Math.sin(radians);
	const y = -Math.cos(radians);
	const half = (Math.abs(width * x) + Math.abs(height * y)) / 2;
	return {
		start: { x: width / 2 - x * half, y: height / 2 - y * half },
		end: { x: width / 2 + x * half, y: height / 2 + y * half },
	};
}

export function lineOf(gradient: Gradient, box: Box): Line {
	const { width, height } = box;
	if (gradient.kind === "radial") {
		const { centerX = 50, centerY = 50, reach = 100 } = gradient;
		const start = {
			x: (width * centerX) / 100,
			y: (height * centerY) / 100,
		};
		return { start, end: { x: start.x + (width * reach) / 200, y: start.y } };
	}
	const { line, angle } = gradient;
	if (!line) return spanning(angle, box);
	return {
		start: { x: (width * line.startX) / 100, y: (height * line.startY) / 100 },
		end: { x: (width * line.endX) / 100, y: (height * line.endY) / 100 },
	};
}

export function moveEnd(
	gradient: Gradient,
	box: Box,
	which: End,
	point: Point,
): void {
	const { width, height } = box;
	const line = { ...lineOf(gradient, box), [which]: point };
	if (gradient.kind === "radial") {
		if (which === "start") {
			gradient.centerX = percent(point.x, width);
			gradient.centerY = percent(point.y, height);
		} else
			gradient.reach = Math.max(1, percent(point.x - line.start.x, width / 2));
		return;
	}
	const { start, end } = line;
	if (Math.hypot(end.x - start.x, end.y - start.y) < shortest) return;
	gradient.angle = angleOf(line);
	gradient.line = {
		startX: percent(start.x, width),
		startY: percent(start.y, height),
		endX: percent(end.x, width),
		endY: percent(end.y, height),
	};
}

export function turnTo(gradient: Gradient, box: Box, angle: number): void {
	if (gradient.kind !== "linear") return;
	if (gradient.line) {
		const { start, end } = lineOf(gradient, box);
		const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
		const half = Math.hypot(end.x - start.x, end.y - start.y) / 2;
		const radians = (angle * Math.PI) / 180;
		const x = Math.sin(radians) * half;
		const y = -Math.cos(radians) * half;
		gradient.line = {
			startX: percent(middle.x - x, box.width),
			startY: percent(middle.y - y, box.height),
			endX: percent(middle.x + x, box.width),
			endY: percent(middle.y + y, box.height),
		};
	}
	gradient.angle = angle;
}

export function toCss(gradient: Gradient, box: Box): string {
	const stops = (place: (position: number) => number) =>
		[...gradient.stops]
			.sort((a, b) => a.position - b.position)
			.map(
				({ color, opacity, position }) =>
					`${hex(color, opacity)} ${place(position)}%`,
			)
			.join(", ");
	if (gradient.kind === "radial") {
		const { centerX = 50, centerY = 50, reach = 100 } = gradient;
		return `radial-gradient(${reach / 2}% ${reach / 2}% at ${centerX}% ${centerY}%, ${stops((position) => position)})`;
	}
	if (!gradient.line)
		return `linear-gradient(${gradient.angle}deg, ${stops((position) => position)})`;
	const { start, end } = lineOf(gradient, box);
	const length = Math.hypot(end.x - start.x, end.y - start.y);
	const direction = {
		x: (end.x - start.x) / length,
		y: (end.y - start.y) / length,
	};
	const angle = (Math.atan2(direction.x, -direction.y) * 180) / Math.PI;
	const whole = spanning(angle, box);
	const span = Math.hypot(
		whole.end.x - whole.start.x,
		whole.end.y - whole.start.y,
	);
	const before =
		(start.x - whole.start.x) * direction.x +
		(start.y - whole.start.y) * direction.y;
	return `linear-gradient(${angle}deg, ${stops(
		(position) => ((before + (length * position) / 100) / span) * 100,
	)})`;
}

export function toCssWithin(
	gradient: Gradient,
	box: Box,
	part: Box & Point,
): string {
	if (gradient.kind === "radial") {
		const { centerX = 50, centerY = 50, reach = 100 } = gradient;
		const x = (box.width * centerX) / 100 - part.x;
		const y = (box.height * centerY) / 100 - part.y;
		const size = `${(box.width * reach) / 200}px ${(box.height * reach) / 200}px`;
		const stops = [...gradient.stops]
			.sort((a, b) => a.position - b.position)
			.map(
				({ color, opacity, position }) => `${hex(color, opacity)} ${position}%`,
			)
			.join(", ");
		return `radial-gradient(${size} at ${x}px ${y}px, ${stops})`;
	}
	const { start, end } = lineOf(gradient, box);
	const line = {
		startX: percent(start.x - part.x, part.width),
		startY: percent(start.y - part.y, part.height),
		endX: percent(end.x - part.x, part.width),
		endY: percent(end.y - part.y, part.height),
	};
	return toCss({ ...gradient, line }, part);
}

export const hex = (color: string, opacity: number) =>
	`${color}${Math.round(opacity * 255)
		.toString(16)
		.padStart(2, "0")}`;
