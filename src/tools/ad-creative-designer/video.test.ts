import assert from "node:assert/strict";
import { test } from "node:test";
import {
	evenSize,
	leadingPlay,
	mp4FromSamples,
	playSeconds,
	shownTime,
	videoSamples,
} from "./client/video.ts";

test("H.264 sizes stay even, and 1080 by 1350 is unchanged", () => {
	assert.deepEqual(evenSize(1080, 1350), { width: 1080, height: 1350 });
	assert.deepEqual(evenSize(1080, 607.5), { width: 1080, height: 608 });
	assert.deepEqual(evenSize(1080, 1), { width: 1080, height: 2 });
});

test("a video lasts the animation length times the number of plays", () => {
	const once = { duration: 2, speed: 1, fps: 60 };
	assert.equal(playSeconds(once), 2);
	assert.equal(playSeconds({ duration: 1, speed: 6, fps: 60 }), 1 / 6);
	const samples = videoSamples(once, 3);
	assert.equal(samples.count, 120 * 3);
	assert.equal(samples.count * samples.frameSeconds, 6);
	assert.equal(
		leadingPlay([
			{ duration: 1, speed: 1, fps: 30 },
			{ duration: 2, speed: 1, fps: 60 },
		])?.duration,
		2,
	);
	assert.equal(shownTime(once, 2, 0), 0);
	assert.equal(shownTime(once, 2, 2), 0);
	assert.equal(shownTime(once, 2, 3.5), 1.5);
	assert.equal(shownTime(once, 2, 4), 2);
});

test("an MP4 has a video track and no sound", () => {
	const file = mp4FromSamples(
		1080,
		1350,
		1_000_000,
		new Uint8Array([1, 2, 3]),
		[
			{ data: new Uint8Array([9, 9]), duration: 33333, key: true },
			{ data: new Uint8Array([8]), duration: 33333, key: false },
		],
	);
	const text = new TextDecoder().decode(file);
	assert.equal(text.includes("ftyp"), true);
	assert.equal(text.includes("avc1"), true);
	assert.equal(text.includes("soun"), false);
	const view = new DataView(file.buffer);
	let offset = 0;
	while (offset + 8 <= file.length) {
		const size = view.getUint32(offset);
		assert.ok(size >= 8);
		assert.ok(offset + size <= file.length);
		offset += size;
	}
	assert.equal(offset, file.length);
});
