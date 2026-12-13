/**
 * The SP-404 MIDI decoder against the v5.50 note map and CC table
 * (docs/reference/roland-v550/12-appendix-specs-midi.md, pp. 167–172).
 */
import { describe, expect, it } from 'vitest';
import { decodeMessage, matchesListen, MODE_A_PAD_BY_NOTE } from './decode.js';

const noteOn = (channel: number, note: number, velocity = 100) => [
	0x90 | (channel - 1),
	note,
	velocity
];

describe('mode A pads', () => {
	it('maps the note map’s corners to their pads', () => {
		expect(decodeMessage(noteOn(1, 36))?.pad).toBe(13);
		expect(decodeMessage(noteOn(1, 48))?.pad).toBe(1);
		expect(decodeMessage(noteOn(1, 51))?.pad).toBe(4);
		expect(decodeMessage(noteOn(1, 39))?.pad).toBe(16);
	});

	it('reads the bank from the channel (J is channel 10)', () => {
		expect(decodeMessage(noteOn(10, 48))?.bank).toBe('J');
	});

	it('reads note 35 as EXT SOURCE', () => {
		expect(decodeMessage(noteOn(1, 35))?.kind).toBe('ext');
	});

	it('ignores velocity 0 (the chart transmits no note-off)', () => {
		expect(decodeMessage(noteOn(1, 36, 0))).toBeNull();
	});

	it('gives every pad its own note', () => {
		expect(new Set(Object.values(MODE_A_PAD_BY_NOTE)).size).toBe(16);
	});
});

describe('other notes', () => {
	it('counts any pad for an any-pad step', () => {
		expect(matchesListen({ type: 'any-pad' }, decodeMessage(noteOn(2, 40))!)).toBe(true);
	});

	it('counts a mode B note as a pad without inventing its number', () => {
		expect(decodeMessage(noteOn(3, 60))?.kind).toBe('pad');
		expect(decodeMessage(noteOn(3, 60))?.pad).toBeUndefined();
	});

	it('counts chromatic notes on channel 16 as a pad', () => {
		expect(decodeMessage(noteOn(16, 40))?.kind).toBe('pad');
	});
});

describe('control changes', () => {
	it('reads CC16 as CTRL 1 and CC8 as the crossfade', () => {
		expect(decodeMessage([0xb0, 16, 40])?.controls[0]).toBe('CTRL 1');
		expect(decodeMessage([0xb0, 8, 10])?.kind).toBe('dj-xfade');
	});

	it('reads CC20 127 on channel 1 as play, and 0 as not play', () => {
		expect(decodeMessage([0xb0, 20, 127])?.kind).toBe('dj-play');
		expect(decodeMessage([0xb0, 20, 0])?.kind).not.toBe('dj-play');
	});

	it('matches sync and bend steps', () => {
		expect(matchesListen({ type: 'dj-sync' }, decodeMessage([0xb1, 22, 127])!)).toBe(true);
		expect(matchesListen({ type: 'dj-bend' }, decodeMessage([0xb0, 24, 127])!)).toBe(true);
	});
});

describe('messages the SP does not transmit', () => {
	it('ignores program change', () => {
		expect(decodeMessage([0xc0, 4, 0])).toBeNull();
	});

	it('reads clock as clock', () => {
		expect(decodeMessage([0xf8])?.kind).toBe('clock');
	});
});
