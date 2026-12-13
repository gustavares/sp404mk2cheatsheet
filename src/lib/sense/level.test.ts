/** The audio check's helpers: a steady loop gives a tempo hint, a wobbly one stays quiet. */
import { describe, expect, it } from 'vitest';
import { sustainedAbove, tempoHint } from './level.js';

describe('tempoHint', () => {
	it('hints 120 BPM for steady onsets', () => {
		expect(tempoHint([0, 500, 1000, 1500, 2000, 2500])).toBe(120);
	});

	it('stays quiet for wobbly onsets', () => {
		expect(tempoHint([0, 400, 900, 1500, 2300, 2800])).toBeNull();
	});
});

describe('sustainedAbove', () => {
	const samples = [0, 100, 200, 300, 400, 500, 600].map((at) => ({ at, rms: 0.2 }));

	it('confirms a level that rose above the baseline and stayed up', () => {
		expect(sustainedAbove(samples, 0.02, 500, 600)).toBe(true);
	});

	it('does not confirm when the baseline was already that loud', () => {
		expect(sustainedAbove(samples, 0.2, 500, 600)).toBe(false);
	});
});
