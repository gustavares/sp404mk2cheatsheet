/**
 * The audio store (lessons, the Visualizer and the jam recorder) on a fake Web Audio graph
 * (testing/webaudio.ts). It listens to the SP without ever reaching the speakers, and whatever
 * order Listen, Stop, a switch between inputs and an unplug come in, it never claims to listen to
 * an input that isn't connected.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MONITOR_RELEASE_MS } from '#lib/audio/monitor.js';
import {
	FakeAudioContext,
	FakeWorkletNode,
	MIC_INPUT,
	SP_INPUT,
	SP_OUTPUT,
	SPEAKERS_OUTPUT,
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
	FakeAudioContext.rate = 48000;
	const media = fakeMediaDevices(devices, options);
	vi.stubGlobal('navigator', { mediaDevices: media });
	vi.stubGlobal('window', { isSecureContext: true });
	vi.stubGlobal('AudioContext', FakeAudioContext);
	vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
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

/** What the input feeds with Monitor off: the lesson meter, the scope, the spectrum, the splitter. */
const ANALYSERS_ONLY = ['analyser', 'analyser', 'analyser', 'splitter'];
const kinds = (nodes: Iterable<FakeNode>) => [...nodes].map((node) => node.kind).sort();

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

describe('Monitor', () => {
	it('is off when listening starts, and then nothing reaches the speakers', async () => {
		const { audioStore, graph } = await setup([SP_INPUT, MIC_INPUT, SPEAKERS_OUTPUT]);
		expect(audioStore.monitor).toBe(false);
		await audioStore.start();
		const { ctx, input, speakers } = graph();
		expect(audioStore.status).toBe('running');
		expect(audioStore.monitoring).toBe(false);
		expect(kinds(input!.outputs)).toEqual(ANALYSERS_ONLY);
		expect(speakers.inputs.size).toBe(0);
		expect(ctx.nodesOf('gain')).toHaveLength(0);
	});

	it('plays the SP straight to the speakers through one gain when turned on', async () => {
		const { audioStore, graph } = await setup([SP_INPUT, MIC_INPUT, SPEAKERS_OUTPUT]);
		await audioStore.start();
		audioStore.setMonitor(true);
		const { ctx, input, speakers } = graph();
		const [gain] = ctx.nodesOf('gain');
		expect(audioStore.monitoring).toBe(true);
		expect([...gain.inputs]).toEqual([input]);
		expect([...gain.outputs]).toEqual([speakers]);
		expect([...speakers.inputs]).toEqual([gain]);
		expect(audioStore.outputKnown).toBe(true);
		expect(audioStore.outputIsSP).toBe(false);
	});

	it('resumes the AudioContext inside the click that turns it on', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { ctx } = graph();
		ctx.state = 'suspended';
		const before = ctx.resumeCalls;
		audioStore.setMonitor(true); // no await in between: the browser still sees the click
		expect(ctx.resumeCalls).toBe(before + 1);
		expect(ctx.state).toBe('running');
	});

	it('disconnects the speakers when turned off, leaving the input as before', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		audioStore.setMonitor(false);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		const { input, speakers } = graph();
		expect(speakers.inputs.size).toBe(0);
		expect(kinds(input!.outputs)).toEqual(ANALYSERS_ONLY);
	});

	it('never plays an input that isn’t the SP, so a microphone can’t feed back', async () => {
		const { audioStore, graph } = await setup([MIC_INPUT, SPEAKERS_OUTPUT]);
		await audioStore.start();
		audioStore.setMonitor(true);
		const { ctx, speakers } = graph();
		expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
		expect(audioStore.monitor).toBe(true);
		expect(audioStore.monitoring).toBe(false);
		expect(speakers.inputs.size).toBe(0);
		expect(ctx.nodesOf('gain')).toHaveLength(0);
	});

	it('goes quiet when another input is picked, and plays again with the SP', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(audioStore.monitoring).toBe(false);
		expect(graph().speakers.inputs.size).toBe(0);
		await audioStore.selectDevice(SP_INPUT.deviceId);
		const { input, speakers } = graph();
		expect(audioStore.monitoring).toBe(true);
		expect(reaches(input!, speakers)).toBe(true);
	});

	it('stays silent while the computer plays through the SP itself, which could feed back', async () => {
		const { audioStore, graph } = await setup([SP_INPUT, MIC_INPUT, SP_OUTPUT]);
		await audioStore.start();
		audioStore.setMonitor(true);
		const { ctx, speakers } = graph();
		expect(audioStore.outputKnown).toBe(true);
		expect(audioStore.outputIsSP).toBe(true);
		expect(audioStore.monitor).toBe(true);
		expect(audioStore.monitoring).toBe(false);
		expect(speakers.inputs.size).toBe(0);
		expect(ctx.nodesOf('gain')).toHaveLength(0);
	});

	it('goes quiet when the computer switches its sound output to the SP, and back', async () => {
		const { audioStore, media, graph } = await setup([SP_INPUT, MIC_INPUT, SPEAKERS_OUTPUT]);
		await audioStore.start();
		audioStore.setMonitor(true);
		expect(reaches(graph().input!, graph().speakers)).toBe(true);

		media.devices = [SP_INPUT, MIC_INPUT, SP_OUTPUT];
		await media.change();
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(audioStore.monitoring).toBe(false);
		expect(graph().speakers.inputs.size).toBe(0);

		media.devices = [SP_INPUT, MIC_INPUT, SPEAKERS_OUTPUT];
		await media.change();
		expect(audioStore.monitoring).toBe(true);
		expect(reaches(graph().input!, graph().speakers)).toBe(true);
	});

	it('knows when the browser doesn’t say where it plays sound', async () => {
		const { audioStore } = await setup([SP_INPUT, MIC_INPUT]);
		await audioStore.start();
		audioStore.setMonitor(true);
		expect(audioStore.outputKnown).toBe(false);
		expect(audioStore.monitoring).toBe(true);
	});

	it('goes quiet when the SP is unplugged and plays again when it comes back', async () => {
		const { audioStore, media, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		media.streams.at(-1)!.track.end();
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(audioStore.status).toBe('disconnected');
		expect(graph().speakers.inputs.size).toBe(0);
		await media.change();
		const { input, speakers } = graph();
		expect(audioStore.status).toBe('running');
		expect(reaches(input!, speakers)).toBe(true);
	});

	it('turns off with Stop, so the next Listen starts silent', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		audioStore.setMonitor(true);
		const { ctx, speakers } = graph();
		audioStore.stop();
		expect(ctx.state).toBe('closed');
		expect(speakers.inputs.size).toBe(0);
		expect(audioStore.monitor).toBe(false);
		await audioStore.start();
		expect(audioStore.status).toBe('running');
		expect(graph().speakers.inputs.size).toBe(0);
	});
});

/**
 * Opening an input waits for the permission prompt, then for the AudioContext when it's
 * suspended. Whatever comes during those waits (Stop, a newer switch, an unplug), the store ends
 * up describing the input that's really connected, or none.
 */
describe('capture taps (the jam recorder)', () => {
	const none = { onBlock: () => undefined };
	/** The newest capture tap made on a context. */
	const tapOf = (ctx: FakeAudioContext) => ctx.nodesOf('tap').at(-1) as FakeWorkletNode;

	it('records straight off the input, with no way to the speakers, while Monitor plays', async () => {
		const { audioStore, graph } = await setup([SP_INPUT, MIC_INPUT, SPEAKERS_OUTPUT]);
		await audioStore.start();
		audioStore.setMonitor(true);
		expect(await audioStore.startCapture(none)).not.toBeNull();
		const { ctx, input, speakers } = graph();
		const tap = tapOf(ctx);
		expect(audioStore.monitoring).toBe(true);
		expect(reaches(input!, speakers)).toBe(true);
		expect([...tap.inputs]).toEqual([input]);
		expect(tap.outputs.size).toBe(0);
		expect(reaches(tap, speakers)).toBe(false);
	});

	it('hands over each block in order, and Stop waits for the audio thread to flush', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const blocks: Float32Array[][] = [];
		const capture = (await audioStore.startCapture({ onBlock: (b) => blocks.push(b) }))!;
		const tap = tapOf(graph().ctx);
		const first = [new Float32Array(2048).fill(0.25), new Float32Array(2048)];
		const second = [new Float32Array(512).fill(-0.5), new Float32Array(512)];
		tap.post(first);
		tap.post(second);
		const stopping = capture.stop();
		expect(tap.port.sent).toEqual(['flush']);
		await stopping;
		expect(blocks).toEqual([first, second]);
		expect(capture.frames).toBe(2560);
		expect(tap.inputs.size).toBe(0);
	});

	it('follows the input when you pick another one', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		await audioStore.startCapture(none);
		const tap = tapOf(graph().ctx);
		const sp = graph().input;
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		expect(graph().input).not.toBe(sp);
		expect([...tap.inputs]).toEqual([graph().input]);
	});

	it('lets go of a stopped tap, so the next input doesn’t feed it', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const capture = (await audioStore.startCapture(none))!;
		const tap = tapOf(graph().ctx);
		await capture.stop();
		await audioStore.selectDevice(MIC_INPUT.deviceId);
		expect(tap.inputs.size).toBe(0);
	});

	it('records nothing when not listening, and says when listening has stopped', async () => {
		const { audioStore } = await setup();
		expect(await audioStore.startCapture(none)).toBeNull();
		await audioStore.start();
		const capture = (await audioStore.startCapture(none))!;
		expect(capture.ended).toBe(false);
		audioStore.stop();
		expect(capture.ended).toBe(true);
		// Stop doesn't wait for an audio thread that has gone.
		const stopping = capture.stop();
		await settle();
		await expect(stopping).resolves.toBeUndefined();
	});

	it('keeps a tap that loads after Stop off the next input', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const old = graph().ctx;
		const pending = audioStore.startCapture(none);
		audioStore.stop();
		await pending;
		await audioStore.start();
		const { ctx, input } = graph();
		expect(ctx).not.toBe(old);
		expect(tapOf(old).inputs.size).toBe(0);
		for (const node of input!.outputs) expect(node.context).toBe(ctx);
	});
});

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

	it.each(['browsers', 'spec'] as const)(
		'never lets an older switch put the microphone on the speakers (%s timing)',
		async (hold) => {
			const { audioStore, graph, open } = await setup();
			await audioStore.start();
			audioStore.setMonitor(true);
			await audioStore.selectDevice(MIC_INPUT.deviceId);
			await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
			const { ctx, speakers } = graph();
			ctx.state = 'suspended';
			ctx.holdResumes = hold;

			const toSp = audioStore.selectDevice(SP_INPUT.deviceId);
			await settle();
			const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
			await settle();
			ctx.settleResumes();
			await Promise.all([toSp, toMic]);
			await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);

			expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
			expect(audioStore.monitoring).toBe(false);
			expect(speakers.inputs.size).toBe(0);
			expect(open()).toEqual([MIC_INPUT]);
		}
	);

	it('plays only the input it names when Monitor is turned on mid-switch', async () => {
		const { audioStore, graph } = await setup();
		await audioStore.start();
		const { ctx, speakers } = graph();
		ctx.state = 'suspended';
		ctx.holdResumes = 'browsers';

		const toMic = audioStore.selectDevice(MIC_INPUT.deviceId);
		await settle();
		audioStore.setMonitor(true);
		expect(audioStore.deviceLabel).toBe(MIC_INPUT.label);
		expect(speakers.inputs.size).toBe(0);

		ctx.settleResumes();
		await toMic;
		expect(audioStore.status).toBe('running');
		expect(audioStore.monitoring).toBe(false);
		expect(speakers.inputs.size).toBe(0);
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
