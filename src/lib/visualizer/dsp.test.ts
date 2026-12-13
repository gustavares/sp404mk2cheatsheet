import { describe, expect, it } from 'vitest';
import { A2, SAMPLE_RATE, saw, scopeBuffer } from '#lib/testing/signals.js';
import {
	buildColormap,
	formatCents,
	formatHz,
	logFrequency,
	logPosition,
	noteName,
	PitchDetector
} from './dsp.js';

describe('the pitch readout', () => {
	it('names a saw’s note, frequency and cents', () => {
		const pitch = new PitchDetector(8192).detect(scopeBuffer(saw(A2), -12), SAMPLE_RATE);
		expect(pitch?.frequency).toBeCloseTo(110, 1);
		expect(pitch?.clarity).toBeGreaterThan(0.9);
		expect(noteName(pitch!.frequency)).toEqual({ name: 'A2', cents: 0 });
	});

	it('hears nothing in silence', () => {
		expect(new PitchDetector(8192).detect(new Float32Array(16384), SAMPLE_RATE)).toBeNull();
	});

	it('prints notes, hertz and cents the same way everywhere', () => {
		expect(noteName(261.63)).toEqual({ name: 'C4', cents: 0 });
		expect(noteName(450).name).toBe('A4');
		expect(noteName(450).cents).toBe(39);
		expect(formatHz(146.83)).toBe('146.8 Hz');
		expect(formatHz(1320)).toBe('1.32 kHz');
		expect(formatCents(-32.4)).toBe('−32¢');
		expect(formatCents(0)).toBe('+0¢');
	});
});

describe('the spectrum axis and colours', () => {
	it('maps frequencies to a log axis and back', () => {
		expect(logPosition(20, 20, 20000)).toBe(0);
		expect(logPosition(20000, 20, 20000)).toBeCloseTo(1, 12);
		expect(logPosition(632.46, 20, 20000)).toBeCloseTo(0.5, 4);
		expect(logFrequency(logPosition(440, 20, 20000), 20, 20000)).toBeCloseTo(440, 9);
	});

	it('builds a 256-step colour map through its stops', () => {
		const lut = buildColormap([
			[0, [0, 0, 0]],
			[1, [255, 128, 0]]
		]);
		expect(lut).toHaveLength(256 * 4);
		expect([...lut.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
		expect([...lut.subarray(255 * 4)]).toEqual([255, 128, 0, 255]);
	});
});
