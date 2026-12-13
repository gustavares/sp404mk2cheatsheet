/**
 * The jam recorder on the fake Web Audio graph (testing/webaudio.ts), with the take storage
 * stubbed: it records the SP into 24-bit WAV takes, runs past the S-1's five minutes to a
 * two-hour cap, and keeps what it has when listening stops or the browser won't store a take.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Take } from '#lib/recorder/takes.js';
import {
	FakeAudioContext,
	FakeWorkletNode,
	SP_INPUT,
	fakeMediaDevices
} from '#lib/testing/webaudio.js';

const BLOCK = 2048;

/** A fresh recorder, listening to the SP at `rate` Hz, with take storage that can refuse. */
async function setup(rate = 48000) {
	vi.resetModules();
	FakeAudioContext.instances = [];
	FakeAudioContext.startState = 'running';
	FakeAudioContext.startHold = null;
	FakeAudioContext.rate = rate;
	const unload = new Set<unknown>();
	vi.stubGlobal('navigator', { mediaDevices: fakeMediaDevices([SP_INPUT]) });
	vi.stubGlobal('window', {
		isSecureContext: true,
		addEventListener: (type: string, listener: unknown) =>
			type === 'beforeunload' && unload.add(listener),
		removeEventListener: (type: string, listener: unknown) => unload.delete(listener)
	});
	vi.stubGlobal('AudioContext', FakeAudioContext);
	vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
	const storage = { saved: [] as Take[], deleted: [] as string[], refuse: false };
	vi.doMock('#lib/recorder/takes.js', () => ({
		listTakes: async () => [],
		saveTake: async (take: Take) => {
			if (storage.refuse) throw new DOMException('Storage is full', 'QuotaExceededError');
			storage.saved.push(take);
			return take.id;
		},
		deleteTake: async (id: string) => {
			storage.deleted.push(id);
		}
	}));
	const { audioStore } = await import('#lib/stores/audio.svelte.js');
	const { recorderStore } = await import('#lib/stores/recorder.svelte.js');
	await audioStore.start();
	await recorderStore.load();
	/** Plays `seconds` of a steady stereo signal into the newest capture tap. */
	const play = (seconds: number, left = 0.5, right = -0.25) => {
		const tap = FakeAudioContext.instances.at(-1)!.nodesOf('tap').at(-1) as FakeWorkletNode;
		let frames = Math.round(seconds * rate);
		while (frames > 0) {
			const n = Math.min(BLOCK, frames);
			tap.post([new Float32Array(n).fill(left), new Float32Array(n).fill(right)]);
			frames -= n;
		}
	};
	/** Records `seconds` and stops. */
	const take = async (seconds = 1) => {
		await recorderStore.start();
		play(seconds);
		await recorderStore.stop();
	};
	return { audioStore, recorder: recorderStore, storage, play, take, unload };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
/** Past the recorder's next look at the input (every 250 ms). */
const check = () => vi.advanceTimersByTimeAsync(300);

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.doUnmock('#lib/recorder/takes.js');
});

describe('recording', () => {
	it('records the SP into a 24-bit stereo WAV take and keeps it', async () => {
		const { recorder, storage, take } = await setup();
		await take(1);
		expect(recorder.recording).toBe(false);
		expect(storage.saved).toHaveLength(1);
		const saved = storage.saved[0];
		expect(saved).toMatchObject({ name: 'Jam 1', duration: 1, sampleRate: 48000, channelCount: 2 });
		expect(saved.wav.type).toBe('audio/wav');
		expect(saved.wav.size).toBe(44 + 48000 * 6);
		const file = new Uint8Array(await saved.wav.arrayBuffer());
		expect(String.fromCharCode(...file.subarray(0, 4))).toBe('RIFF');
		// The first frame: left 0.5, right −0.25, as little-endian 24-bit.
		expect([...file.subarray(44, 50)]).toEqual([0x00, 0x00, 0x40, 0x00, 0x00, 0xe0]);
		expect(recorder.takes.map((t) => t.name)).toEqual(['Jam 1']);
		expect(recorder.message).toBe('Saved “Jam 1” (0:01.0, 0.3\u00a0MB).');
	});

	it('shows the time, level and clipping while it records', async () => {
		const { recorder, play } = await setup();
		await recorder.start();
		play(2.5, 0.5, -0.25);
		expect(recorder.recording).toBe(true);
		expect(recorder.elapsed).toBeCloseTo(2.5);
		expect(recorder.level).toBeCloseTo(0.5);
		expect(recorder.clipped).toBe(false);
		expect(recorder.live.length).toBeGreaterThan(0);
		play(0.1, 1, -1);
		expect(recorder.clipped).toBe(true);
		await recorder.stop();
		expect(recorder.level).toBe(0);
	});

	it('runs past the S-1’s five minutes and stops itself at two hours', async () => {
		// A low sample rate keeps two hours of audio quick to make.
		const { recorder, storage, play } = await setup(100);
		await recorder.start();
		play(5 * 60 + 1);
		expect(recorder.recording).toBe(true);
		play(2 * 60 * 60);
		await settle();
		expect(recorder.recording).toBe(false);
		expect(storage.saved).toHaveLength(1);
		expect(storage.saved[0].duration).toBe(7200);
		expect(storage.saved[0].wav.size).toBe(44 + 7200 * 100 * 6);
		expect(storage.saved[0].peaks.length).toBeLessThanOrEqual(2400);
		expect(recorder.message).toBe('Stopped at the 2:00:00 limit; the take was saved.');
	});

	it('keeps the last blocks, which the audio thread flushes after Stop', async () => {
		const { recorder, storage, play } = await setup();
		await recorder.start();
		play(1);
		const stopping = recorder.stop();
		play(0.5);
		await stopping;
		expect(storage.saved[0].duration).toBe(1.5);
	});

	it('throws away a take too short to keep', async () => {
		const { recorder, storage, take } = await setup();
		await take(0.1);
		expect(storage.saved).toHaveLength(0);
		expect(recorder.takes).toHaveLength(0);
		expect(recorder.message).toBe('That take was too short to keep.');
	});

	it('needs the input to be listening first', async () => {
		const { audioStore, recorder } = await setup();
		audioStore.stop();
		await recorder.start();
		expect(recorder.recording).toBe(false);
		expect(recorder.message).toMatch(/Listen to the SP/);
	});

	it('asks before the tab closes only while it records', async () => {
		const { recorder, play, unload } = await setup();
		expect(unload.size).toBe(0);
		await recorder.start();
		expect(unload.size).toBe(1);
		play(1);
		await recorder.stop();
		expect(unload.size).toBe(0);
	});
});

describe('keeping what was recorded', () => {
	it('saves the take when listening stops', async () => {
		const { audioStore, recorder, storage, play } = await setup();
		await recorder.start();
		play(3);
		audioStore.stop();
		await check();
		expect(recorder.recording).toBe(false);
		expect(storage.saved[0].duration).toBe(3);
		expect(recorder.message).toBe(
			'The audio input stopped, so the take was saved up to that point.'
		);
	});

	it('saves the take when listening stops and starts again between two checks', async () => {
		const { audioStore, recorder, storage, play } = await setup();
		await recorder.start();
		play(3);
		audioStore.stop();
		await audioStore.start();
		expect(audioStore.status).toBe('running');
		await check();
		expect(recorder.recording).toBe(false);
		expect(storage.saved[0].duration).toBe(3);
	});

	it('keeps a take the browser won’t store, and says to download it', async () => {
		const { recorder, storage, take } = await setup();
		await take(1);
		storage.refuse = true;
		await take(1);
		expect(recorder.takes).toHaveLength(2);
		expect(recorder.persistent).toBe(false);
		expect(recorder.message).toMatch(/download it before closing the tab/);
		// Deleting the take stored before it still makes room.
		const stored = recorder.takes.find((t) => t.name === 'Jam 1')!;
		await recorder.remove(stored.id);
		expect(storage.deleted).toEqual([stored.id]);
	});

	it('deletes a take from storage, and never gives the next one a name already in the list', async () => {
		const { recorder, storage, take } = await setup();
		await take();
		await take();
		await take();
		const first = recorder.takes.find((t) => t.name === 'Jam 1')!;
		await recorder.remove(first.id);
		expect(storage.deleted).toEqual([first.id]);
		await take();
		expect(recorder.takes.map((t) => t.name)).toEqual(['Jam 4', 'Jam 3', 'Jam 2']);
	});
});

describe('formatting', () => {
	it('shows minutes and tenths, then hours, never ahead of the time', async () => {
		const { formatDuration } = await import('#lib/stores/recorder.svelte.js');
		expect(formatDuration(0)).toBe('0:00.0');
		expect(formatDuration(2.3)).toBe('0:02.3');
		expect(formatDuration(59.96)).toBe('0:59.9');
		expect(formatDuration(61.25)).toBe('1:01.2');
		expect(formatDuration(3599.99)).toBe('59:59.9');
		expect(formatDuration(3600)).toBe('1:00:00');
		expect(formatDuration(7200)).toBe('2:00:00');
	});

	it('shows sizes in MB, then GB', async () => {
		const { formatSize } = await import('#lib/stores/recorder.svelte.js');
		expect(formatSize(288_044)).toBe('0.3\u00a0MB');
		expect(formatSize(1024 ** 3)).toBe('1.00\u00a0GB');
		expect(formatSize(7200 * 48000 * 6 + 44)).toBe('1.93\u00a0GB');
	});
});
