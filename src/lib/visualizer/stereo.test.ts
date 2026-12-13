import { describe, expect, it } from 'vitest';
import { stereoStats, vectorscopePoints } from './stereo.js';

const N = 4096;
const tone = (phase = 0, gain = 1) =>
	Float32Array.from({ length: N }, (_, i) => gain * Math.sin((2 * Math.PI * 7 * i) / N + phase));
/** Deterministic white noise. */
function noise(seed: number) {
	let s = seed;
	return Float32Array.from({ length: N }, () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 31 - 1;
	});
}

describe('stereo measurements', () => {
	it('read a mono signal as fully correlated, centred and without width', () => {
		const x = tone();
		const s = stereoStats(x, x);
		expect(s.correlation).toBeCloseTo(1, 9);
		expect(s.balance).toBeCloseTo(0, 9);
		expect(s.width).toBeCloseTo(0, 9);
	});

	it('read a signal on one side only as fully panned', () => {
		const s = stereoStats(tone(), new Float32Array(N));
		expect(s.balance).toBeCloseTo(-1, 9);
		expect(Number.isNaN(s.correlation)).toBe(true);
		expect(stereoStats(tone(0, 0.5), tone()).balance).toBeCloseTo(1 / 3, 6);
	});

	it('read opposite polarity as −1 correlation and full width', () => {
		const s = stereoStats(tone(), tone(Math.PI));
		expect(s.correlation).toBeCloseTo(-1, 6);
		expect(s.width).toBeCloseTo(1, 6);
	});

	it('read unrelated channels (a wide reverb or chorus) as about zero correlation', () => {
		const s = stereoStats(noise(1), noise(2));
		expect(Math.abs(s.correlation)).toBeLessThan(0.08);
		expect(s.width).toBeCloseTo(0.5, 1);
	});
});

describe('the vectorscope', () => {
	it('stands a mono signal upright and lays out-of-phase flat', () => {
		const x = tone();
		const mono = vectorscopePoints(x, x, 256);
		for (let i = 0; i < mono.length; i += 2) expect(mono[i]).toBeCloseTo(0, 9);
		const flat = vectorscopePoints(x, tone(Math.PI), 256);
		for (let i = 1; i < flat.length; i += 2) expect(flat[i]).toBeCloseTo(0, 6);
	});

	it('leans left for left-only and right for right-only', () => {
		const x = tone(0.3);
		const zero = new Float32Array(N);
		const left = vectorscopePoints(x, zero, 64);
		const right = vectorscopePoints(zero, x, 64);
		for (let i = 0; i < left.length; i += 2) {
			// Up-left: x = −y; up-right: x = y.
			expect(left[i]).toBeCloseTo(-left[i + 1], 9);
			expect(right[i]).toBeCloseTo(right[i + 1], 9);
		}
		expect(vectorscopePoints(x, x, 10)).toHaveLength(20);
	});
});
