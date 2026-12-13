import { describe, expect, it } from 'vitest';
import { applyMirror, emptyMirror, mirrorHeard } from './mirror.js';

/** A control change on a 1-based MIDI channel. */
const cc = (channel: number, number: number, value: number) => [0xb0 + channel - 1, number, value];

describe('DJ mode levels and crossfader', () => {
	it('keeps CH1, CH2 and pattern sequencer levels, and turns the knob that sent them', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 7, 100))).toEqual({ flash: ['CTRL 1'], hold: [] });
		expect(applyMirror(state, cc(2, 7, 64))).toEqual({ flash: ['CTRL 2'], hold: [] });
		expect(applyMirror(state, cc(3, 7, 20))).toEqual({ flash: ['CTRL 1'], hold: [] });
		expect([state.decks[1].level, state.decks[2].level, state.decks[3].level]).toEqual([
			100, 64, 20
		]);
		expect(state.knobs).toEqual({ 'CTRL 1': 20, 'CTRL 2': 64, 'CTRL 3': null });
	});

	it('reads X-FADE from CC8 on channel 1 only (chart example: 127 is all CH2)', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 8, 127))).toEqual({ flash: ['CTRL 3'], hold: [] });
		expect(state.xfade).toBe(127);
		expect(state.knobs['CTRL 3']).toBe(127);
		expect(applyMirror(state, cc(2, 8, 0))).toBeNull();
		expect(state.xfade).toBe(127);
	});

	it('ignores CC7 on channels the chart doesn’t list', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(4, 7, 90))).toBeNull();
		expect(mirrorHeard(state).dj).toBe(false);
	});
});

describe('DJ mode buttons', () => {
	it('tracks play/pause, SYNC and CUE per channel, flashing their pads', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 20, 127))).toEqual({ flash: ['PAD 13'], hold: [] });
		expect(applyMirror(state, cc(2, 22, 127))).toEqual({ flash: ['PAD 12'], hold: [] });
		expect(applyMirror(state, cc(2, 23, 127))).toEqual({ flash: ['PAD 16'], hold: [] });
		expect(state.decks[1].playing).toBe(true);
		expect(state.decks[2].sync).toBe(true);
		expect(state.decks[2].cue).toBe(true);
		applyMirror(state, cc(1, 20, 0));
		applyMirror(state, cc(2, 22, 0));
		expect(state.decks[1].playing).toBe(false);
		expect(state.decks[2].sync).toBe(false);
	});

	it('counts the chart’s own example value 1 as play', () => {
		const state = emptyMirror();
		applyMirror(state, [0xb0, 0x14, 0x01]);
		expect(state.decks[1].playing).toBe(true);
	});

	it('holds return, BEND and BPM pads down until 0 lets them go', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 24, 127))).toEqual({
			flash: [],
			hold: [{ id: 'PAD 1', down: true }]
		});
		expect(state.decks[1].held['bend+']).toBe(true);
		expect(applyMirror(state, cc(2, 21, 127))?.hold).toEqual([{ id: 'PAD 11', down: true }]);
		expect(applyMirror(state, cc(2, 27, 127))?.hold).toEqual([{ id: 'PAD 8', down: true }]);
		expect(applyMirror(state, cc(1, 24, 0))?.hold).toEqual([{ id: 'PAD 1', down: false }]);
		expect(state.decks[1].held['bend+']).toBe(false);
		expect(state.decks[2].held).toMatchObject({ return: true, 'bpm-': true });
	});

	it('keeps the pattern sequencer’s buttons without lighting pads the manual doesn’t name', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(3, 20, 127))).toEqual({ flash: [], hold: [] });
		expect(applyMirror(state, cc(3, 26, 127))).toEqual({ flash: [], hold: [] });
		expect(state.decks[3].playing).toBe(true);
		expect(state.decks[3].held['bpm+']).toBe(true);
		expect(mirrorHeard(state).decks).toEqual([3]);
	});
});

describe('effect knobs', () => {
	it('keeps Ctrl 1–6 per bus, and only Ctrl 1–3 turn the knobs on the drawing', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 16, 0))).toEqual({ flash: ['CTRL 1'], hold: [] });
		expect(applyMirror(state, cc(3, 80, 127))).toEqual({ flash: [], hold: [] });
		expect(applyMirror(state, cc(5, 18, 64))).toEqual({ flash: ['CTRL 3'], hold: [] });
		expect(applyMirror(state, cc(4, 82, 9))).toEqual({ flash: [], hold: [] });
		expect(state.fx[1]).toEqual([0, null, null, null, null, null]);
		expect(state.fx[3]).toEqual([null, null, null, 127, null, null]);
		expect(state.fx[4]).toEqual([null, null, null, null, null, 9]);
		expect(state.fx[5]).toEqual([null, null, 64, null, null, null]);
		expect(state.knobs).toEqual({ 'CTRL 1': 0, 'CTRL 2': null, 'CTRL 3': 64 });
		expect(mirrorHeard(state).fx).toEqual([1, 3, 4, 5]);
	});

	it('leaves channels above 5 and the EFX switch and number to the activity line', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(6, 16, 10))).toBeNull();
		expect(applyMirror(state, cc(1, 19, 127))).toBeNull();
		expect(applyMirror(state, cc(1, 83, 1))).toBeNull();
	});
});

describe('looper mode', () => {
	it('follows REC, the CTRL 3 knob and the last looper action on channel 1', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 88, 127))).toEqual({ flash: ['REC'], hold: [] });
		expect(state.looper.sampling).toBe(true);
		expect(applyMirror(state, cc(1, 90, 33))).toEqual({ flash: ['CTRL 3'], hold: [] });
		expect(state.looper.ctrl3).toBe(33);
		expect(state.knobs['CTRL 3']).toBe(33);
		expect(applyMirror(state, cc(1, 89, 127))).toEqual({ flash: ['RESAMPLE'], hold: [] });
		expect(state.looper.last).toBe('overdub');
		applyMirror(state, cc(1, 88, 0));
		expect(state.looper.sampling).toBe(false);
	});

	it('names UNDO and REDO from CC91, and ignores a release of the other buttons', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(1, 91, 127))).toEqual({
			flash: ['SHIFT', 'PATTERN SELECT'],
			hold: []
		});
		expect(state.looper.last).toBe('undo');
		applyMirror(state, cc(1, 91, 0));
		expect(state.looper.last).toBe('redo');
		applyMirror(state, cc(1, 87, 127));
		expect(state.looper.last).toBe('delete');
		expect(applyMirror(state, cc(1, 86, 0))).toEqual({ flash: ['PITCH/SPEED'], hold: [] });
		expect(state.looper.last).toBe('delete');
		applyMirror(state, cc(1, 85, 127));
		expect(state.looper.last).toBe('exit');
	});

	it('ignores looper numbers on other channels', () => {
		const state = emptyMirror();
		expect(applyMirror(state, cc(2, 88, 127))).toBeNull();
		expect(mirrorHeard(state).looper).toBe(false);
	});
});

describe('messages the mirror leaves alone', () => {
	it('ignores note-ons (decode.ts lights pads), clock and short messages', () => {
		const state = emptyMirror();
		expect(applyMirror(state, [0x90, 48, 100])).toBeNull();
		expect(applyMirror(state, [0xf8])).toBeNull();
		expect(applyMirror(state, [0xb0, 7])).toBeNull();
		expect(state).toEqual(emptyMirror());
	});
});
