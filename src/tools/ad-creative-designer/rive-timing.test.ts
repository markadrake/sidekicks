import assert from "node:assert/strict";
import { test } from "node:test";
import type { LinearAnimation } from "@rive-app/webgl2-advanced";

Object.assign(globalThis, {
	HTMLCanvasElement: class {
		getContext() {}
	},
});

const { frameTime, linearTiming, playbackFrame } = await import(
	"./client/rive-draw.ts"
);

const fields = (values: {
	duration: number;
	fps: number;
	workStart?: number;
	workEnd?: number;
	enableWorkArea?: boolean;
	speed?: number;
}) =>
	linearTiming({
		duration: values.duration,
		fps: values.fps,
		workStart: values.workStart ?? 4294967295,
		workEnd: values.workEnd ?? 4294967295,
		enableWorkArea: values.enableWorkArea ?? false,
		speed: values.speed ?? 1,
	} as unknown as LinearAnimation);

test("a linear animation's duration is its length in seconds", () => {
	assert.deepEqual(fields({ duration: 60, fps: 60 }), {
		duration: 1,
		speed: 1,
		start: 0,
		direction: 1,
	});
	assert.deepEqual(
		fields({
			duration: 120,
			fps: 60,
			workStart: 0,
			workEnd: 60,
			enableWorkArea: true,
			speed: 6,
		}),
		{ duration: 1, speed: 6, start: 0, direction: 1 },
	);
	assert.deepEqual(
		fields({
			duration: 180,
			fps: 60,
			workStart: 30,
			workEnd: 90,
			enableWorkArea: true,
		}),
		{ duration: 1, speed: 1, start: 0.5, direction: 1 },
	);
	assert.deepEqual(fields({ duration: 60, fps: 60, speed: -2 }), {
		duration: 1,
		speed: 2,
		start: 1,
		direction: -1,
	});
	assert.equal(fields({ duration: 60, fps: 0 }).duration, 0);
	assert.equal(fields({ duration: 60, fps: 60, speed: 0 }).speed, 1);
});

test("a frame is a step of one over the animation's fps", () => {
	assert.equal(playbackFrame(0, 60), 0);
	assert.equal(playbackFrame(1, 60), 60);
	assert.equal(playbackFrame(1.017, 60), 61);
	assert.equal(frameTime(61, 60), 61 / 60);
	assert.equal(playbackFrame(1, 0), 0);
	assert.equal(frameTime(10, 0), 0);
});
