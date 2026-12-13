/**
 * The jam recorder's waveform peaks: the live view keeps the newest, a take's merges as it grows
 * and still matches the audio, and both come down to a drawable number of points.
 */
import { describe, expect, it } from 'vitest';
import { PeakBuckets, reducePeaks } from './peaks.js';

/** Min/max of the loudest channel (and zero) over each run of `size` frames, the slow way. */
function expected(channels: Float32Array[], size: number): number[] {
	const out: number[] = [];
	const frames = channels[0].length;
	for (let from = 0; from < frames; from += size) {
		let lo = 0;
		let hi = 0;
		for (const channel of channels) {
			for (let i = from; i < Math.min(frames, from + size); i++) {
				lo = Math.min(lo, channel[i]);
				hi = Math.max(hi, channel[i]);
			}
		}
		out.push(lo, hi);
	}
	return out;
}

function stereo(frames: number): Float32Array[] {
	return [
		Float32Array.from({ length: frames }, (_, i) => Math.sin(i * 0.013) * (i / frames)),
		Float32Array.from({ length: frames }, (_, i) => Math.cos(i * 0.007) * 0.3)
	];
}

describe('PeakBuckets', () => {
	it('gives the loudest channel’s min and max per bucket, and the block’s peak', () => {
		const buckets = new PeakBuckets(4);
		const peak = buckets.add([
			Float32Array.from([0.1, 0.5, -0.2, 0, 0.3, 0.2, 0.1, 0.1]),
			Float32Array.from([0, -0.7, 0.1, 0, 0.1, 0.1, 0.1, 0.1])
		]);
		expect(buckets.pairs.map((v) => +v.toFixed(3))).toEqual([-0.7, 0.5, 0, 0.3]);
		expect(peak).toBeCloseTo(0.7);
	});

	it('keeps only the newest pairs for the live view', () => {
		const buckets = new PeakBuckets(2, { keep: 3 });
		const audio = stereo(40);
		buckets.add(audio);
		expect(buckets.pairs).toEqual(expected(audio, 2).slice(-6));
	});

	it('merges as a take grows, and still matches the audio', () => {
		const audio = stereo(100_000);
		const buckets = new PeakBuckets(8, { limit: 50 });
		for (let at = 0; at < 100_000; at += 2048) {
			buckets.add(audio.map((channel) => channel.subarray(at, at + 2048)));
		}
		const pairs = buckets.finish();
		expect(pairs.length / 2).toBeGreaterThanOrEqual(50);
		expect(pairs.length / 2).toBeLessThanOrEqual(100);
		expect(buckets.size).toBe(1024);
		expect(pairs).toEqual(expected(audio, 1024));
	});

	it('counts the bucket still filling once the take ends', () => {
		const buckets = new PeakBuckets(4);
		buckets.add([Float32Array.from([0.1, 0.2, 0.3, 0.4, -0.5])]);
		expect(buckets.pairs).toHaveLength(2);
		expect(buckets.finish().map((v) => +v.toFixed(3))).toEqual([0, 0.4, -0.5, 0]);
	});
});

describe('reducePeaks', () => {
	it('leaves a short take as it is', () => {
		expect([...reducePeaks([-0.5, 0.5, -0.25, 0.25], 10)]).toEqual([-0.5, 0.5, -0.25, 0.25]);
	});

	it('merges a long one down to the points asked for', () => {
		const audio = stereo(12_000);
		const reduced = reducePeaks(expected(audio, 10), 100);
		expect(reduced).toHaveLength(200);
		expect([...reduced]).toEqual(expected(audio, 120).map(Math.fround));
	});
});
