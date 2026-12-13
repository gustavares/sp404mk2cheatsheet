import { describe, expect, it } from 'vitest';
import {
	A2,
	D3,
	SAMPLE_RATE,
	SCOPE_SIZE,
	saw,
	scopeBuffer,
	scopeFrame,
	square
} from '#lib/testing/signals.js';
import {
	autoGainTarget,
	FREE_RUN_SECONDS,
	MAX_GAIN,
	QUIET_AFTER_MS,
	QUIET_PEAK,
	SignalWatch,
	tooQuiet
} from './scope.js';

describe('the oscilloscope window', () => {
	it('locks two whole cycles of a pitched sound', () => {
		const { pitch, shown } = scopeFrame(scopeBuffer(square(D3), -12));
		expect(pitch?.frequency).toBeCloseTo(D3, 1);
		expect(shown.locked).toBe(true);
		expect(shown.cycles).toBe(2);
		// Two D3 cycles: 13.6 ms.
		expect((shown.span / SAMPLE_RATE) * 1000).toBeCloseTo(13.62, 1);
	});

	it('stands still from frame to frame', () => {
		// The same saw heard 7 ms apart: the left edge lands on the same point of the wave.
		const wave = saw(A2, 1);
		const phases = [0, 336, 672, 1008].map((later) => {
			const end = wave.length - 2000 + later;
			const { pitch, shown } = scopeFrame(scopeBuffer(wave.subarray(0, end), -12));
			expect(shown.locked).toBe(true);
			const period = SAMPLE_RATE / A2;
			const at = end - SCOPE_SIZE + shown.start;
			expect(pitch?.frequency).toBeCloseTo(A2, 1);
			return at % period;
		});
		for (const phase of phases) expect(phase).toBeCloseTo(phases[0], 0);
	});

	it('free-runs over 20 ms when nothing is pitched', () => {
		const { pitch, shown } = scopeFrame(new Float32Array(SCOPE_SIZE));
		expect(pitch).toBeNull();
		expect(shown.locked).toBe(false);
		expect(shown.cycles).toBe(0);
		expect(shown.span).toBe(Math.round(SAMPLE_RATE * FREE_RUN_SECONDS));
	});
});

describe('auto gain and the quiet-input hint', () => {
	it('scales a window’s peak to 0.9, between ×1 and ×16', () => {
		expect(autoGainTarget(0.5, 1)).toBeCloseTo(1.8, 9);
		expect(autoGainTarget(10 ** (-40 / 20), 1)).toBe(MAX_GAIN);
		expect(autoGainTarget(1, 3)).toBe(1);
		expect(autoGainTarget(0, 3)).toBe(3);
	});

	it('suggests more level when a sound is too quiet to draw at half height (about −31 dBFS)', () => {
		expect(tooQuiet(10 ** (-40 / 20))).toBe(true);
		expect(tooQuiet(10 ** (-32 / 20))).toBe(true);
		expect(tooQuiet(10 ** (-30 / 20))).toBe(false);
		expect(tooQuiet(10 ** (-6 / 20))).toBe(false);
	});
});

describe('"No signal"', () => {
	it('is never shown while a quiet note is locked', () => {
		// −60 dBFS: under the silence threshold, yet the pitch detector hears it and the scope locks.
		const buffer = scopeBuffer(square(D3), -60);
		const { pitch, shown } = scopeFrame(buffer);
		let peak = 0;
		for (let i = buffer.length - 4096; i < buffer.length; i++)
			peak = Math.max(peak, Math.abs(buffer[i]));
		expect(peak).toBeLessThan(QUIET_PEAK);
		expect(shown.locked).toBe(true);
		const watch = new SignalWatch(0);
		for (let now = 0; now <= 3 * QUIET_AFTER_MS; now += 16) watch.hear(now, peak, pitch !== null);
		expect(watch.silent(3 * QUIET_AFTER_MS)).toBe(false);
		expect(tooQuiet(peak)).toBe(true);
	});

	it('is shown after 1.5 s with neither a level nor a pitch, and cleared by either', () => {
		const watch = new SignalWatch(0);
		for (let now = 0; now <= QUIET_AFTER_MS; now += 16) watch.hear(now, 0, false);
		expect(watch.silent(QUIET_AFTER_MS)).toBe(false);
		watch.hear(QUIET_AFTER_MS + 100, 0, false);
		expect(watch.silent(QUIET_AFTER_MS + 100)).toBe(true);
		watch.hear(QUIET_AFTER_MS + 116, 0.2, false);
		expect(watch.silent(QUIET_AFTER_MS + 116)).toBe(false);
		watch.hear(4 * QUIET_AFTER_MS, 0, true);
		expect(watch.silent(4 * QUIET_AFTER_MS)).toBe(false);
	});
});
