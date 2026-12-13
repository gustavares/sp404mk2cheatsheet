/**
 * The live mirror on the cheat sheet page: what the SP-404MKII reports over MIDI, kept as state
 * the page can draw. Only control changes the v5.50 MIDI implementation chart lists
 * (docs/reference/roland-v550/12-appendix-specs-midi.md, pp. 168–170):
 *
 * - DJ mode (*8): CC7 levels (CH1 on channel 1, CH2 on 2, the pattern sequencer on 3), CC8 X-FADE
 *   (channel 1), and CC20–27 play/pause, return, SYNC, CUE, BEND± and BPM± (channels 1–3).
 * - Effects (*7): CC16–18 Ctrl 1–3 and CC80–82 Ctrl 4–6 on channels 1–4 (BUS 1–4) and 5 (INPUT).
 * - Looper mode (*8, channel 1): CC85 EXIT, CC86 PITCH/SPEED, CC87 DEL, CC88 REC, CC89 RESAMPLE,
 *   CC90 CTRL 3 and CC91 SHIFT + PATTERN SELECT. The chart lists these in a footnote, not in its
 *   Transmitted column, so whether the SP sends them is unverified.
 *
 * Pads arrive as note-ons, which `decodeMessage` (decode.ts) already lights. The SP sends no
 * note-off, program change, pitch bend or SysEx, so nothing here waits for one.
 */

/** DJ mode's MIDI channels: 1 is CH1, 2 is CH2, 3 the pattern sequencer. */
export const DECKS = [1, 2, 3] as const;
export type Deck = (typeof DECKS)[number];

/** Effect buses by MIDI channel: 1–4 are BUS 1–4, 5 is INPUT (chart *7). */
export const FX_BUSES = [1, 2, 3, 4, 5] as const;
export type FxBus = (typeof FX_BUSES)[number];

export type Knob = 'CTRL 1' | 'CTRL 2' | 'CTRL 3';

/** DJ buttons that send 127 while pressed and 0 when let go. */
export const DJ_HOLDS = ['return', 'bend+', 'bend-', 'bpm+', 'bpm-'] as const;
export type DjHold = (typeof DJ_HOLDS)[number];

export interface DeckState {
	/** CC7, 0–127. */
	level: number | null;
	playing: boolean | null;
	sync: boolean | null;
	cue: boolean | null;
	held: Record<DjHold, boolean>;
}

export type LooperAction = 'exit' | 'tempo-reset' | 'delete' | 'overdub' | 'undo' | 'redo';

export interface MirrorState {
	decks: Record<Deck, DeckState>;
	/** CC8, 0–127: the chart's CH1:CH2 balance is (127 − value):value. */
	xfade: number | null;
	/** Ctrl 1–6 per effect bus, 0–127. */
	fx: Record<FxBus, (number | null)[]>;
	looper: {
		sampling: boolean | null;
		/** CC90: BPM while sampling, PLAY-RATE while playing back. */
		ctrl3: number | null;
		last: LooperAction | null;
	};
	/** Where each knob on the drawing was last turned, whatever it controlled then. */
	knobs: Record<Knob, number | null>;
}

/** What the drawing shows for one message: controls to flash, and buttons pressed or let go. */
export interface MirrorLights {
	flash: string[];
	hold: { id: string; down: boolean }[];
}

export function emptyMirror(): MirrorState {
	const deck = (): DeckState => ({
		level: null,
		playing: null,
		sync: null,
		cue: null,
		held: { return: false, 'bend+': false, 'bend-': false, 'bpm+': false, 'bpm-': false }
	});
	const bus = () => [null, null, null, null, null, null];
	return {
		decks: { 1: deck(), 2: deck(), 3: deck() },
		xfade: null,
		fx: { 1: bus(), 2: bus(), 3: bus(), 4: bus(), 5: bus() },
		looper: { sampling: null, ctrl3: null, last: null },
		knobs: { 'CTRL 1': null, 'CTRL 2': null, 'CTRL 3': null }
	};
}

/** Whether the mirror has heard anything for each of its parts. */
export function mirrorHeard(state: MirrorState) {
	const deck = (d: DeckState) =>
		d.level !== null ||
		d.playing !== null ||
		d.sync !== null ||
		d.cue !== null ||
		DJ_HOLDS.some((hold) => d.held[hold]);
	return {
		decks: DECKS.filter((id) => deck(state.decks[id])),
		dj: state.xfade !== null || DECKS.some((id) => deck(state.decks[id])),
		fx: FX_BUSES.filter((id) => state.fx[id].some((value) => value !== null)),
		looper:
			state.looper.sampling !== null || state.looper.ctrl3 !== null || state.looper.last !== null
	};
}

/** CH1 and CH2 pads in DJ mode (manual p. 94). The pattern sequencer's are not printed. */
const DJ_PADS: Record<number, [number, number]> = {
	20: [13, 15], // play/pause
	21: [9, 11], // return to the start
	22: [10, 12], // SYNC
	23: [14, 16], // CUE
	24: [1, 3], // BEND+
	25: [5, 7], // BEND-
	26: [2, 4], // BPM+
	27: [6, 8] // BPM-
};

const DJ_HOLD_BY_CC: Record<number, DjHold> = {
	21: 'return',
	24: 'bend+',
	25: 'bend-',
	26: 'bpm+',
	27: 'bpm-'
};

/**
 * Looper buttons: CC → [faceplate id, what 127 does]. The chart gives 0 no meaning for these, so
 * they flash rather than stay lit until a release that may never come.
 */
const LOOPER_BUTTONS: Record<number, [string, LooperAction]> = {
	85: ['EXIT', 'exit'],
	86: ['PITCH/SPEED', 'tempo-reset'],
	87: ['DEL', 'delete'],
	89: ['RESAMPLE', 'overdub']
};

const FX_CTRL_BY_CC: Record<number, number> = { 16: 0, 17: 1, 18: 2, 80: 3, 81: 4, 82: 5 };

/**
 * Applies one MIDI message to `state` (in place, so a Svelte `$state` object updates only what
 * changed) and returns what to light on the drawing, or null when the mirror doesn't use it.
 * The chart prints 0 and 127 for buttons, but its own example sends 1 for play, so any value
 * above 0 counts as on.
 */
export function applyMirror(state: MirrorState, data: Uint8Array | number[]): MirrorLights | null {
	if (data.length < 3 || (data[0] & 0xf0) !== 0xb0) return null;
	const channel = (data[0] & 0x0f) + 1;
	const cc = data[1];
	const value = data[2];
	const on = value > 0;
	const lights: MirrorLights = { flash: [], hold: [] };

	// Effects: Ctrl 1–6 on BUS 1–4 and INPUT. Only Ctrl 1–3 are the knobs on the drawing.
	if (cc in FX_CTRL_BY_CC && channel <= 5) {
		const ctrl = FX_CTRL_BY_CC[cc];
		state.fx[channel as FxBus][ctrl] = value;
		if (ctrl < 3) turn(state, lights, `CTRL ${ctrl + 1}` as Knob, value);
		return lights;
	}

	// DJ mode levels and crossfader.
	if (cc === 7 && channel <= 3) {
		state.decks[channel as Deck].level = value;
		turn(state, lights, channel === 2 ? 'CTRL 2' : 'CTRL 1', value);
		return lights;
	}
	if (cc === 8 && channel === 1) {
		state.xfade = value;
		turn(state, lights, 'CTRL 3', value);
		return lights;
	}

	// DJ mode buttons.
	if (cc >= 20 && cc <= 27 && channel <= 3) {
		const deck = state.decks[channel as Deck];
		const pad = channel <= 2 ? `PAD ${DJ_PADS[cc][channel - 1]}` : null;
		const hold = DJ_HOLD_BY_CC[cc];
		if (hold) {
			deck.held[hold] = on;
			if (pad) lights.hold.push({ id: pad, down: on });
			return lights;
		}
		if (cc === 20) deck.playing = on;
		else if (cc === 22) deck.sync = on;
		else deck.cue = on;
		if (pad) lights.flash.push(pad);
		return lights;
	}

	// Looper mode, channel 1 only.
	if (channel !== 1) return null;
	if (cc in LOOPER_BUTTONS) {
		const [id, action] = LOOPER_BUTTONS[cc];
		if (on) state.looper.last = action;
		lights.flash.push(id);
		return lights;
	}
	if (cc === 88) {
		state.looper.sampling = on;
		lights.flash.push('REC');
		return lights;
	}
	if (cc === 90) {
		state.looper.ctrl3 = value;
		turn(state, lights, 'CTRL 3', value);
		return lights;
	}
	if (cc === 91) {
		state.looper.last = on ? 'undo' : 'redo';
		lights.flash.push('SHIFT', 'PATTERN SELECT');
		return lights;
	}
	return null;
}

function turn(state: MirrorState, lights: MirrorLights, knob: Knob, value: number) {
	state.knobs[knob] = value;
	lights.flash.push(knob);
}
