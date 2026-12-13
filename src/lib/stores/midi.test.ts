/**
 * The MIDI store with a fake Web MIDI port: what lights on the drawing and what the live mirror
 * keeps, from the messages an SP-404MKII sends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeInput {
	readonly id: string;
	readonly name: string;
	state: 'connected' | 'disconnected' = 'connected';
	onmidimessage: ((event: { data: Uint8Array }) => void) | null = null;

	constructor(id: string, name: string) {
		this.id = id;
		this.name = name;
	}

	send(...bytes: number[]) {
		this.onmidimessage?.({ data: new Uint8Array(bytes) });
	}
}

async function setup() {
	vi.resetModules();
	const sp = new FakeInput('sp', 'SP-404MKII');
	const access = { inputs: new Map([[sp.id, sp]]), onstatechange: null as (() => void) | null };
	vi.stubGlobal('navigator', { userAgent: 'Chrome', requestMIDIAccess: async () => access });
	vi.stubGlobal('window', { isSecureContext: true });
	const { midiStore } = await import('#lib/stores/midi.svelte.js');
	await midiStore.connect();
	return { midiStore, sp, access };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('the live mirror in the MIDI store', () => {
	it('picks the SP’s port and flashes the pad a note-on names', async () => {
		const { midiStore, sp } = await setup();
		expect(midiStore.inputReady).toBe(true);
		sp.send(0x90, 48, 100); // bank A, pad 1
		expect(midiStore.liveButtons).toEqual(['PAD 1']);
		vi.advanceTimersByTime(700);
		expect(midiStore.liveButtons).toEqual([]);
	});

	it('keeps a DJ pad lit while it’s held, and lets it go on release', async () => {
		const { midiStore, sp } = await setup();
		sp.send(0xb1, 25, 127); // CH2 BEND-: pad 7
		vi.advanceTimersByTime(3000);
		expect(midiStore.liveButtons).toEqual(['PAD 7']);
		expect(midiStore.mirror.decks[2].held['bend-']).toBe(true);
		sp.send(0xb1, 25, 0);
		expect(midiStore.liveButtons).toEqual([]);
	});

	it('keeps levels, effect knobs and the looper for the page to show', async () => {
		const { midiStore, sp } = await setup();
		sp.send(0xb0, 7, 90);
		sp.send(0xb0, 8, 30);
		sp.send(0xb4, 81, 12); // INPUT Ctrl 5
		sp.send(0xb0, 88, 127);
		expect(midiStore.mirror.decks[1].level).toBe(90);
		expect(midiStore.mirror.xfade).toBe(30);
		expect(midiStore.mirror.fx[5][4]).toBe(12);
		expect(midiStore.mirror.looper.sampling).toBe(true);
		expect(midiStore.mirror.knobs).toEqual({ 'CTRL 1': 90, 'CTRL 2': null, 'CTRL 3': 30 });
		expect(midiStore.lastHit?.label).toBe('CC 88 ch 1 = 127');
	});

	it('starts over when the SP goes away, so nothing stays held', async () => {
		const { midiStore, sp, access } = await setup();
		sp.send(0xb0, 7, 90);
		sp.send(0xb0, 24, 127);
		sp.state = 'disconnected';
		access.onstatechange?.();
		expect(midiStore.held).toEqual({});
		expect(midiStore.mirror.decks[1].level).toBeNull();
		vi.advanceTimersByTime(700);
		expect(midiStore.liveButtons).toEqual([]);
	});

	it('clears the mirror on disconnect', async () => {
		const { midiStore, sp } = await setup();
		sp.send(0xb2, 26, 127); // pattern sequencer BPM+
		expect(midiStore.mirror.decks[3].held['bpm+']).toBe(true);
		midiStore.disconnect();
		expect(midiStore.mirror.decks[3].held['bpm+']).toBe(false);
		expect(midiStore.liveButtons).toEqual([]);
	});
});
