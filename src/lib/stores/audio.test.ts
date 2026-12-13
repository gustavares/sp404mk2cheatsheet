/**
 * The audio store (lessons and the Visualizer) on a fake Web Audio graph (testing/webaudio.ts). It
 * listens to the SP without ever reaching the speakers, and whatever order Listen, Stop, a switch
 * between inputs and an unplug come in, it never claims to listen to an input that isn't connected.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	FakeAudioContext,
	MIC_INPUT,
	SP_INPUT,
	fakeMediaDevices,
	reaches,
	type FakeDevice,
	type FakeMediaOptions,
	type FakeNode
} from '#lib/testing/webaudio.js';

/** A fresh store with these devices plugged in. */
async function setup(devices: FakeDevice[] = [SP_INPUT, MIC_INPUT], options?: FakeMediaOptions) {
	vi.resetModules();
	FakeAudioContext.instances = [];
	FakeAudioContext.startState = 'running';
	FakeAudioContext.startHold = null;
	const media = fakeMediaDevices(devices, options);
	vi.stubGlobal('navigator', { mediaDevices: media });
	vi.stubGlobal('window', { isSecureContext: true });
	vi.stubGlobal('AudioContext', FakeAudioContext);
	const { audioStore } = await import('#lib/stores/audio.svelte.js');
	/** The store's context, its live input node and the speakers. */
	const graph = () => {
		const ctx = FakeAudioContext.instances.at(-1)!;
		const input = ctx.nodesOf('input').findLast((n) => n.outputs.size > 0) ?? null;
		return { ctx, input, speakers: ctx.destination };
	};
	/** The devices whose streams are still open. */
	const open = () => media.streams.filter((s) => !s.track.stopped).map((s) => s.track.device);
	return { audioStore, media, graph, open };
}

/** Lets pending promises settle (getUserMedia and the like); timers stay where they are. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('listening', () => {
	it('opens the SP, names it, and never sends it to the speakers', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { input, speakers } = graph();
		expect(audioStore.status).toBe('running');
		expect(audioStore.deviceLabel).toBe(SP_INPUT.label);
		expect(audioStore.devices.map((d) => d.deviceId)).toEqual(['sp', 'mic']);
		expect(reaches(input!, speakers)).toBe(false);
	});

	it('feeds the Visualizer’s analysers, and none of them reaches the speakers', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { input, speakers } = graph();
		const { scope, spectrum, stereo } = audioStore;
		expect(scope?.fftSize).toBe(16384);
		expect(spectrum?.fftSize).toBe(8192);
		expect(audioStore.sampleRate).toBe(48000);
		expect(audioStore.channelCount).toBe(2);
		expect(audioStore.spSelected).toBe(true);
		for (const node of [scope, spectrum, stereo?.left, stereo?.right]) {
			expect(reaches(input!, node as unknown as FakeNode)).toBe(true);
		}
		expect(reaches(input!, speakers)).toBe(false);
	});

	it('knows when the open input isn’t the SP', async () => {
		const { audioStore } = await setup();
		await audioStore.start();
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		expect(audioStore.spSelected).toBe(false);
	});

	it('drops the Visualizer’s analysers on Stop', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { ctx } = graph();
		audioStore.stop();
		expect(audioStore.scope).toBeNull();
		expect(audioStore.spectrum).toBeNull();
		expect(audioStore.stereo).toBeNull();
		expect(audioStore.sampleRate).toBe(0);
		expect(audioStore.channelCount).toBe(0);
		expect(audioStore.spSelected).toBe(false);
		for (const node of ctx.nodes) expect(node.outputs.size).toBe(0);
	});

	it('switches to the SP once names are visible, when the browser hid them', async () => {
		const { audioStore, open } = await setup([MIC_INPUT, SP_INPUT], { hideLabels: true });
		await audioStore.start();
		expect(audioStore.status).toBe('running');
		expect(audioStore.deviceLabel).toBe(SP_INPUT.label);
		expect(open()).toEqual([SP_INPUT]);
	});
});

/**
 * Opening an input waits for the permission prompt, then for the AudioContext when it's
 * suspended. Whatever comes during those waits (Stop, a newer switch, an unplug), the store ends
 * up describing the input that's really connected, or none.
 */
describe('Listen, Stop, switches and unplugs in any order', () => {
	it.each(['grant', 'deny'] as const)(
		'stays stopped when Stop comes while the permission prompt is open (%s)',
		async (answer) => {
			const { audioStore, media, open } = await setup(undefined, { hold: true });
			const starting = audioStore.start();
			await settle();
			expect(audioStore.status).toBe('requesting');
			audioStore.stop();
			media.requests[0][answer]();
			await starting;
			expect(audioStore.status).toBe('idle');
			expect(audioStore.message).toBe('');
			expect(open()).toEqual([]);
		}
	);

	it('never asks for the input when Stop comes before it opens', async () => {
		const { audioStore, media } = await setup();
		const starting = audioStore.start();
		audioStore.stop();
		await starting;
		expect(media.requests).toHaveLength(0);
		expect(audioStore.status).toBe('idle');
	});

	it('never opens the SP after Stop, even when it was about to switch to it', async () => {
		const { audioStore, media, open } = await setup([MIC_INPUT, SP_INPUT], {
			hideLabels: true,
			hold: true
		});
		const starting = audioStore.start();
		await settle();
		media.requests[0].grant(); // the browser's default input: the microphone
		audioStore.stop();
		await settle();
		expect(media.requests).toHaveLength(1);
		expect(audioStore.status).toBe('idle');
		expect(open()).toEqual([]);
		await starting;
	});

	it.each(['browsers', 'spec'] as const)(
		'names the input it connects at once, and keeps the newer of two switches (%s timing)',
		async (hold) => {
			const { audioStore, graph, open } = await setup();
			await audioStore.start();
			await audioStore.selectDevice(MIC_INPUT.deviceId);
			const { ctx } = graph();
			ctx.state = 'suspended';
			ctx.holdResumes = hold;

			// Back to the SP, which waits for the context…
			const toSp = audioStore.selectDevice(SP_INPUT.deviceId);
			await settle();
			expect(audioStore.deviceLabel).toBe(SP_INPUT.label);
			// …and the microphone again before that switch is done.
			const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
			await settle();
			ctx.settleResumes();
			await Promise.all([toSp, toMic]);

			expect(audioStore.status).toBe('running');
			expect(audioStore.deviceId).toBe(MIC_INPUT.deviceId);
			expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
			expect(open()).toEqual([MIC_INPUT]);
		}
	);

	it.each(['rejects', 'resolves'] as const)(
		'stays stopped when Stop comes mid-switch (closing %s the waiting resume)',
		async (closing) => {
			const { audioStore, graph, open } = await setup();
			await audioStore.start();
			const { ctx } = graph();
			ctx.state = 'suspended';
			ctx.holdResumes = 'browsers';
			ctx.closeRejectsResumes = closing === 'rejects';

			const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
			await settle();
			audioStore.stop();
			ctx.settleResumes(); // only matters when closing left the resume waiting
			await toMic;
			expect(audioStore.status).toBe('idle');
			expect(audioStore.message).toBe('');
			expect(audioStore.deviceLabel).toBe('');
			expect(open()).toEqual([]);
			expect(vi.getTimerCount()).toBe(0); // the meter stopped with it
		}
	);

	it('stays disconnected when the SP is unplugged mid-switch, and resumes when it’s back', async () => {
		const { audioStore, media, graph, open } = await setup();
		await audioStore.start();
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		const { ctx } = graph();
		ctx.state = 'suspended';
		ctx.holdResumes = 'browsers';

		const toSp = audioStore.selectDevice(SP_INPUT.deviceId);
		await settle();
		media.streams.at(-1)!.track.end();
		media.devices = [MIC_INPUT];
		ctx.settleResumes();
		await toSp;
		await media.change();
		expect(audioStore.status).toBe('disconnected');
		expect(open()).toEqual([]);

		media.devices = [SP_INPUT, MIC_INPUT];
		await media.change();
		expect(audioStore.status).toBe('running');
		expect(audioStore.deviceLabel).toBe(SP_INPUT.label);
		expect(open()).toEqual([SP_INPUT]);
	});

	it('stays disconnected when the SP is unplugged while it first starts', async () => {
		const { audioStore, media, graph, open } = await setup();
		FakeAudioContext.startState = 'suspended';
		FakeAudioContext.startHold = 'browsers';
		const starting = audioStore.start();
		await settle();
		expect(audioStore.status).toBe('requesting');
		media.streams.at(-1)!.track.end();
		media.devices = [MIC_INPUT];
		graph().ctx.settleResumes();
		await starting;
		expect(audioStore.status).toBe('disconnected');
		expect(open()).toEqual([]);

		media.devices = [SP_INPUT, MIC_INPUT];
		await media.change();
		expect(audioStore.status).toBe('running');
		expect(audioStore.deviceLabel).toBe(SP_INPUT.label);
	});
});
