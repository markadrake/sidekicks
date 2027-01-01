import type { Gradient, GradientStop, Layer, LineLayer } from "./api.js";

const picked = new WeakMap<Gradient, GradientStop>();

export const fewestStops = 2;

export function gradientOn(layer: Layer | undefined): Gradient | undefined {
	if (layer?.kind === "gradient") return layer.gradient;
	return layer?.kind === "text" ? layer.fill : undefined;
}

export function gradientOf(
	kind: Gradient["kind"],
	stops: GradientStop[],
): Gradient {
	return kind === "linear" ? { kind, angle: 135, stops } : { kind, stops };
}

export function pickedStop(gradient: Gradient): GradientStop | undefined {
	const stop = picked.get(gradient);
	return stop && gradient.stops.includes(stop) ? stop : undefined;
}

export const activeStop = (gradient: Gradient): GradientStop =>
	pickedStop(gradient) ?? gradient.stops[0]!;

export function pickStop(gradient: Gradient, stop?: GradientStop): void {
	if (stop) picked.set(gradient, stop);
	else picked.delete(gradient);
}

export const toPosition = (value: number) =>
	Math.round(Math.min(100, Math.max(0, value)));

const channels = (color: string) =>
	[1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));

function blend(
	before: GradientStop,
	after: GradientStop,
	position: number,
): GradientStop {
	const distance = after.position - before.position;
	const share = distance ? (position - before.position) / distance : 0;
	const mix = (from: number, to: number) => from + (to - from) * share;
	const end = channels(after.color);
	const color = channels(before.color)
		.map((value, index) =>
			Math.round(mix(value, end[index]!)).toString(16).padStart(2, "0"),
		)
		.join("");
	return {
		color: `#${color}`,
		opacity: Math.round(mix(before.opacity, after.opacity) * 100) / 100,
		position,
	};
}

export function addStop(gradient: Gradient, at: number): GradientStop {
	const position = toPosition(at);
	const sorted = [...gradient.stops].sort((a, b) => a.position - b.position);
	const after = sorted.find((stop) => stop.position >= position);
	const before = sorted.filter((stop) => stop.position <= position).at(-1);
	const stop = blend(before ?? after!, after ?? before!, position);
	gradient.stops.push(stop);
	pickStop(gradient, stop);
	return stop;
}

export function removeStop(gradient: Gradient, stop: GradientStop): void {
	if (gradient.stops.length <= fewestStops) return;
	gradient.stops.splice(gradient.stops.indexOf(stop), 1);
	pickStop(gradient);
}

export function withFill(
	fill: LineLayer["fill"] | undefined,
	kind: LineLayer["fill"]["kind"],
	angle: number,
): LineLayer["fill"] {
	const color =
		fill?.kind === "solid" ? fill.color : (fill?.stops[0]?.color ?? "#1d2b36");
	if (kind === "solid") return { kind, color };
	const stops =
		!fill || fill.kind === "solid"
			? [
					{ color, opacity: 1, position: 0 },
					{ color: "#102040", opacity: 1, position: 100 },
				]
			: fill.stops.map((stop) => ({ ...stop }));
	return kind === "radial" ? { kind, stops } : { kind, angle, stops };
}
