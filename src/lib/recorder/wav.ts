/**
 * 24-bit PCM WAV for the jam recorder (what Ableton and most DAWs expect for a clean recording),
 * ported from the S-1 cheat sheet's encoder but written as the audio arrives: each block is
 * encoded at once and kept in Blob segments of a few seconds, which the browser can move to disk,
 * so a two-hour set never needs one huge buffer, and Stop has nothing left to encode.
 */

export const BITS_PER_SAMPLE = 24;
const BYTES_PER_SAMPLE = BITS_PER_SAMPLE / 8;
const FULL_SCALE = 0x7fffff;
export const HEADER_BYTES = 44;
/** The RIFF size field (36 + data) is 32 bits: the most audio one WAV file can hold. */
export const MAX_DATA_BYTES = 0xffffffff - 36;
/** Seconds of audio per Blob segment. */
const SEGMENT_SECONDS = 10;

/** The 44-byte header of a 24-bit PCM WAV file holding `dataBytes` of audio. */
export function wavHeader(
	dataBytes: number,
	channelCount: number,
	sampleRate: number
): Uint8Array<ArrayBuffer> {
	const blockAlign = channelCount * BYTES_PER_SAMPLE;
	const view = new DataView(new ArrayBuffer(HEADER_BYTES));
	const text = (offset: number, value: string) => {
		for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
	};
	text(0, 'RIFF');
	view.setUint32(4, 36 + dataBytes, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, channelCount, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * blockAlign, true);
	view.setUint16(32, blockAlign, true);
	view.setUint16(34, BITS_PER_SAMPLE, true);
	text(36, 'data');
	view.setUint32(40, dataBytes, true);
	return new Uint8Array(view.buffer);
}

export interface WavWriterOptions {
	/** Takes no audio past this many frames. It never goes past what one WAV file can hold. */
	maxFrames?: number;
	/** Frames per Blob segment (ten seconds unless a test asks for fewer). */
	segmentFrames?: number;
}

/**
 * Encodes blocks of float samples (one array per channel) as interleaved little-endian 24-bit PCM,
 * clamped to −1…1, and `finish()` returns the WAV file. The channel count is fixed when it's made:
 * a block with fewer channels repeats its first one, and extra channels are left out.
 */
export class WavWriter {
	readonly sampleRate: number;
	readonly channelCount: number;
	readonly maxFrames: number;
	#frames = 0;
	readonly #segment: Uint8Array<ArrayBuffer>;
	#fill = 0;
	readonly #parts: Blob[] = [];

	constructor(sampleRate: number, channelCount: number, options: WavWriterOptions = {}) {
		this.sampleRate = sampleRate;
		this.channelCount = Math.max(1, channelCount);
		const blockAlign = this.channelCount * BYTES_PER_SAMPLE;
		this.maxFrames = Math.min(
			options.maxFrames ?? Infinity,
			Math.floor(MAX_DATA_BYTES / blockAlign)
		);
		const segmentFrames = Math.max(
			1,
			Math.round(options.segmentFrames ?? sampleRate * SEGMENT_SECONDS)
		);
		this.#segment = new Uint8Array(segmentFrames * blockAlign);
	}

	/** Frames written so far. */
	get frames(): number {
		return this.#frames;
	}

	/** `maxFrames` reached: no more audio fits. */
	get full(): boolean {
		return this.#frames >= this.maxFrames;
	}

	/** Encodes a block. Returns how many of its frames fit. */
	write(block: Float32Array[]): number {
		const first = block[0];
		if (!first) return 0;
		const frames = Math.max(0, Math.min(first.length, this.maxFrames - this.#frames));
		const channels = Array.from({ length: this.channelCount }, (_, c) => block[c] ?? first);
		const out = this.#segment;
		let fill = this.#fill;
		for (let i = 0; i < frames; i++) {
			for (const channel of channels) {
				const sample = channel[i];
				const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
				const value = Math.round(clamped * FULL_SCALE);
				out[fill] = value & 0xff;
				out[fill + 1] = (value >> 8) & 0xff;
				out[fill + 2] = (value >> 16) & 0xff;
				fill += BYTES_PER_SAMPLE;
			}
			if (fill === out.length) {
				this.#fill = fill;
				this.#flush();
				fill = 0;
			}
		}
		this.#fill = fill;
		this.#frames += frames;
		return frames;
	}

	/** The WAV file: the header, then every segment. Call it after the last block. */
	finish(): Blob {
		this.#flush();
		const dataBytes = this.#frames * this.channelCount * BYTES_PER_SAMPLE;
		return new Blob([wavHeader(dataBytes, this.channelCount, this.sampleRate), ...this.#parts], {
			type: 'audio/wav'
		});
	}

	#flush() {
		if (this.#fill === 0) return;
		// A Blob keeps a copy of the bytes, so the buffer is reused for the next segment.
		this.#parts.push(new Blob([this.#segment.subarray(0, this.#fill)]));
		this.#fill = 0;
	}
}
