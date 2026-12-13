/**
 * Waveform peaks for the jam recorder, gathered block by block while a take records: min/max
 * pairs of the loudest channel (`[min0, max0, min1, max1, …]`), each covering `size` frames and
 * always including zero, as the S-1 cheat sheet draws them. The live waveform keeps only the
 * newest pairs; a take's waveform merges neighbouring pairs as it grows, so a two-hour set holds
 * as few of them as a short jam.
 */

export interface PeakBucketsOptions {
	/** Keep only this many of the newest pairs (the live waveform). */
	keep?: number;
	/** At twice this many pairs, merge each two into one and double `size` (a whole take). */
	limit?: number;
}

export class PeakBuckets {
	/** Frames per pair. */
	size: number;
	/** The pairs so far, oldest first, without the one still filling. */
	pairs: number[] = [];
	readonly #keep: number;
	readonly #limit: number;
	#lo = 0;
	#hi = 0;
	#fill = 0;

	constructor(size: number, options: PeakBucketsOptions = {}) {
		this.size = Math.max(1, Math.round(size));
		this.#keep = options.keep ?? Infinity;
		this.#limit = options.limit ?? Infinity;
	}

	/** Adds a block (one array per channel). Returns its peak level (1 is full scale). */
	add(block: Float32Array[]): number {
		const frames = block[0]?.length ?? 0;
		let peak = 0;
		for (let i = 0; i < frames; i++) {
			let lo = 0;
			let hi = 0;
			for (const channel of block) {
				const v = channel[i];
				if (v < lo) lo = v;
				if (v > hi) hi = v;
			}
			if (lo < this.#lo) this.#lo = lo;
			if (hi > this.#hi) this.#hi = hi;
			if (++this.#fill === this.size) this.#close();
			const abs = Math.max(-lo, hi);
			if (abs > peak) peak = abs;
		}
		if (this.pairs.length > this.#keep * 2) {
			this.pairs.splice(0, this.pairs.length - this.#keep * 2);
		}
		return peak;
	}

	/** Every pair, the one still filling included: for when the take has ended. */
	finish(): number[] {
		if (this.#fill > 0) this.#close();
		return this.pairs;
	}

	#close() {
		this.pairs.push(this.#lo, this.#hi);
		this.#lo = 0;
		this.#hi = 0;
		this.#fill = 0;
		if (this.pairs.length >= this.#limit * 4) {
			const merged: number[] = [];
			for (let k = 0; k + 3 < this.pairs.length; k += 4) {
				merged.push(
					Math.min(this.pairs[k], this.pairs[k + 2]),
					Math.max(this.pairs[k + 1], this.pairs[k + 3])
				);
			}
			this.pairs = merged;
			this.size *= 2;
		}
	}
}

/** Min/max pairs merged down to at most `points` pairs, for drawing a whole take. */
export function reducePeaks(pairs: ArrayLike<number>, points: number): Float32Array {
	const count = Math.floor(pairs.length / 2);
	if (count <= points) return Float32Array.from({ length: count * 2 }, (_, i) => pairs[i]);
	const out = new Float32Array(points * 2);
	for (let p = 0; p < points; p++) {
		const from = Math.floor((p * count) / points);
		const to = Math.floor(((p + 1) * count) / points);
		let lo = 0;
		let hi = 0;
		for (let k = from; k < to; k++) {
			if (pairs[k * 2] < lo) lo = pairs[k * 2];
			if (pairs[k * 2 + 1] > hi) hi = pairs[k * 2 + 1];
		}
		out[p * 2] = lo;
		out[p * 2 + 1] = hi;
	}
	return out;
}
