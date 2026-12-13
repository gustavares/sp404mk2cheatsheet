import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MONITOR_RELEASE_MS, MonitorRoute } from '#lib/audio/monitor.js';
import { FakeAudioContext, FakeNode, reaches, type FakeGain } from '#lib/testing/webaudio.js';

function setup() {
	const ctx = new FakeAudioContext();
	const input = new FakeNode(ctx, 'input');
	const route = new MonitorRoute(ctx as unknown as BaseAudioContext);
	const play = (node: FakeNode | null) => route.play(node as unknown as AudioNode | null);
	const gain = () => ctx.nodesOf('gain').at(-1) as FakeGain | undefined;
	return { ctx, input, route, play, gain };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('MonitorRoute', () => {
	it('connects nothing to the output until it plays', () => {
		const { ctx, route } = setup();
		expect(ctx.destination.inputs.size).toBe(0);
		expect(ctx.nodesOf('gain')).toHaveLength(0);
		expect(route.connected).toBe(false);
	});

	it('plays the input straight to the output, through one gain that fades in', () => {
		const { ctx, input, route, play, gain } = setup();
		play(input);
		const g = gain()!;
		expect(route.connected).toBe(true);
		expect([...input.outputs]).toEqual([g]);
		expect([...g.outputs]).toEqual([ctx.destination]);
		expect(reaches(input, ctx.destination)).toBe(true);
		// Nothing else in the path: no worklet, no buffer, so no added delay.
		expect(ctx.nodes.map((n) => n.kind).sort()).toEqual(['destination', 'gain', 'input']);
		expect(g.gain.value).toBe(0);
		expect(g.gain.target).toBe(1);
	});

	it('fades out, then disconnects the whole branch', async () => {
		const { ctx, input, route, play, gain } = setup();
		play(input);
		const g = gain()!;
		play(null);
		expect(g.gain.target).toBe(0);
		expect(reaches(input, ctx.destination)).toBe(true);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(route.connected).toBe(false);
		expect(ctx.destination.inputs.size).toBe(0);
		expect(input.outputs.size).toBe(0);
	});

	it('picks the same branch back up when turned on again during the fade', async () => {
		const { ctx, input, route, play, gain } = setup();
		play(input);
		play(null);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS / 3);
		play(input);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS * 2);
		expect(route.connected).toBe(true);
		expect(ctx.nodesOf('gain')).toHaveLength(1);
		expect(gain()!.gain.target).toBe(1);
		expect(reaches(input, ctx.destination)).toBe(true);
	});

	it('moves to a new input without leaving the old one connected', () => {
		const { ctx, input, play, gain } = setup();
		const next = new FakeNode(ctx, 'input');
		play(input);
		play(next);
		expect(reaches(input, ctx.destination)).toBe(false);
		expect(reaches(next, ctx.destination)).toBe(true);
		expect([...gain()!.inputs]).toEqual([next]);
	});

	it('copes with an input that was unplugged first', async () => {
		const { ctx, input, route, play } = setup();
		play(input);
		input.disconnect();
		play(null);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(route.connected).toBe(false);
		expect(ctx.destination.inputs.size).toBe(0);
	});

	it('disconnects at once on close', async () => {
		const { ctx, input, route, play } = setup();
		play(input);
		play(null);
		route.close();
		expect(route.connected).toBe(false);
		expect(ctx.destination.inputs.size).toBe(0);
		expect(input.outputs.size).toBe(0);
		await vi.advanceTimersByTimeAsync(MONITOR_RELEASE_MS);
		expect(ctx.destination.inputs.size).toBe(0);
	});
});
