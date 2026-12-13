/**
 * The jam recorder's streaming 24-bit WAV writer: a valid header, exact samples, and the same file
 * however the audio is cut into blocks and segments.
 */
import { describe, expect, it } from 'vitest';
import { HEADER_BYTES, MAX_DATA_BYTES, WavWriter, wavHeader } from './wav.js';

const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** The signed 24-bit samples of a WAV file's data, in file order. */
function samples(file: Uint8Array): number[] {
	const out: number[] = [];
	for (let at = HEADER_BYTES; at + 2 < file.length; at += 3) {
		const value = file[at] | (file[at + 1] << 8) | (file[at + 2] << 16);
		out.push(value & 0x800000 ? value - 0x1000000 : value);
	}
	return out;
}

/** A few seconds of a two-channel test signal (not a round number of frames). */
function stereo(frames: number): Float32Array[] {
	const left = Float32Array.from({ length: frames }, (_, i) => Math.sin(i * 0.05) * 0.8);
	const right = Float32Array.from({ length: frames }, (_, i) => Math.cos(i * 0.031) * 0.6);
	return [left, right];
}

describe('wavHeader', () => {
	it('describes 24-bit PCM with the data size', () => {
		const view = new DataView(wavHeader(600, 2, 48000).buffer);
		const text = (at: number) =>
			String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
		expect(text(0)).toBe('RIFF');
		expect(view.getUint32(4, true)).toBe(636);
		expect(text(8)).toBe('WAVE');
		expect(text(12)).toBe('fmt ');
		expect(view.getUint16(20, true)).toBe(1);
		expect(view.getUint16(22, true)).toBe(2);
		expect(view.getUint32(24, true)).toBe(48000);
		expect(view.getUint32(28, true)).toBe(288000);
		expect(view.getUint16(32, true)).toBe(6);
		expect(view.getUint16(34, true)).toBe(24);
		expect(text(36)).toBe('data');
		expect(view.getUint32(40, true)).toBe(600);
	});
});

describe('WavWriter', () => {
	it('writes full scale, silence and halves exactly, and clamps what goes past full scale', async () => {
		const writer = new WavWriter(48000, 1);
		writer.write([Float32Array.from([0, 1, -1, 0.5, -0.25, 1.5, -3, NaN])]);
		const file = await bytes(writer.finish());
		expect(file.length).toBe(HEADER_BYTES + 8 * 3);
		expect(samples(file)).toEqual([0, 8388607, -8388607, 4194304, -2097152, 8388607, -8388607, 0]);
	});

	it('makes the same file whatever the block and segment sizes', async () => {
		const audio = stereo(5003);
		const whole = new WavWriter(48000, 2);
		whole.write(audio);
		const expected = await bytes(whole.finish());

		const pieces = new WavWriter(48000, 2, { segmentFrames: 7 });
		for (let at = 0; at < 5003; at += 129) {
			pieces.write(audio.map((channel) => channel.subarray(at, at + 129)));
		}
		expect(pieces.frames).toBe(5003);
		expect(await bytes(pieces.finish())).toEqual(expected);
	});

	it('repeats a mono block on both channels, and leaves out extra channels', async () => {
		const writer = new WavWriter(48000, 2);
		writer.write([Float32Array.from([0.5])]);
		writer.write([Float32Array.from([0.25]), Float32Array.from([-0.25]), Float32Array.from([1])]);
		const file = await bytes(writer.finish());
		expect(samples(file)).toEqual([4194304, 4194304, 2097152, -2097152]);
	});

	it('takes no more than maxFrames, and says when it is full', async () => {
		const writer = new WavWriter(48000, 2, { maxFrames: 1000 });
		expect(writer.write(stereo(600))).toBe(600);
		expect(writer.full).toBe(false);
		expect(writer.write(stereo(600))).toBe(400);
		expect(writer.full).toBe(true);
		expect(writer.write(stereo(600))).toBe(0);
		const file = await bytes(writer.finish());
		expect(file.length).toBe(HEADER_BYTES + 1000 * 6);
		expect(new DataView(file.buffer).getUint32(40, true)).toBe(6000);
	});

	it('never goes past what one WAV file can hold', () => {
		expect(new WavWriter(48000, 2).maxFrames).toBe(Math.floor(MAX_DATA_BYTES / 6));
		expect(new WavWriter(48000, 2, { maxFrames: 1e12 }).maxFrames).toBe(
			Math.floor(MAX_DATA_BYTES / 6)
		);
		// Two hours of 48 kHz stereo fit with room to spare.
		expect(7200 * 48000).toBeLessThan(new WavWriter(48000, 2).maxFrames);
	});
});
