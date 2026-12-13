/**
 * Synthetic signals for the Visualizer's unit tests (nothing in the app imports this), ported from
 * the S-1 cheat sheet: band-limited waves, level scaling, and one oscilloscope frame (pitch and
 * drawn window) through the real modules.
 */
import { PitchDetector, type Pitch } from '#lib/visualizer/dsp.js';
import { scopeWindow, type ScopeWindow } from '#lib/visualizer/scope.js';

export const SAMPLE_RATE = 48000;
/** The scope buffer's length (audio.svelte.ts: SCOPE_FFT_SIZE). */
export const SCOPE_SIZE = 16384;

export const noteHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
/** A2, 110 Hz. */
export const A2 = noteHz(45);
/** D3, 146.8 Hz. */
export const D3 = noteHz(50);

/** A band-limited square (odd harmonics below `maxHz`, peak about 1), `seconds` long. */
export function square(frequency: number, seconds = 0.5, maxHz = 20000): Float32Array {
	const n = Math.round(seconds * SAMPLE_RATE);
	const out = new Float64Array(n);
	for (let k = 1; k * frequency < maxHz; k += 2) {
		// Rotating phasor: sin(w·i) without a Math.sin per sample.
		const w = (2 * Math.PI * k * frequency) / SAMPLE_RATE;
		const cw = Math.cos(w);
		const sw = Math.sin(w);
		const a = 4 / (Math.PI * k);
		let c = 1;
		let s = 0;
		for (let i = 0; i < n; i++) {
			out[i] += a * s;
			const next = c * cw - s * sw;
			s = s * cw + c * sw;
			c = next;
		}
	}
	return Float32Array.from(out);
}

/** A band-limited rising sawtooth (every harmonic at 1/k below `maxHz`, peak about 1). */
export function saw(frequency: number, seconds = 0.5, maxHz = 20000): Float32Array {
	const n = Math.round(seconds * SAMPLE_RATE);
	const out = new Float64Array(n);
	for (let k = 1; k * frequency < maxHz; k++) {
		const w = (2 * Math.PI * k * frequency) / SAMPLE_RATE;
		const cw = Math.cos(w);
		const sw = Math.sin(w);
		const a = (2 / (Math.PI * k)) * (k % 2 === 0 ? 1 : -1);
		let c = 1;
		let s = 0;
		for (let i = 0; i < n; i++) {
			out[i] -= a * s;
			const next = c * cw - s * sw;
			s = s * cw + c * sw;
			c = next;
		}
	}
	return Float32Array.from(out);
}

/** The newest `n` samples of `x` (what the scope's analyser holds), scaled to peak at `dbfs`. */
export function scopeBuffer(x: Float32Array, dbfs: number, n = SCOPE_SIZE): Float32Array {
	const tail = x.subarray(x.length - n);
	let peak = 0;
	for (const v of tail) peak = Math.max(peak, Math.abs(v));
	const gain = peak > 0 ? 10 ** (dbfs / 20) / peak : 0;
	return tail.map((v) => v * gain);
}

/** One oscilloscope frame on `buffer`, as Visualizer.svelte runs it. */
export function scopeFrame(
	buffer: Float32Array,
	cycles = 2
): { pitch: Pitch | null; shown: ScopeWindow } {
	const pitch = new PitchDetector(8192).detect(buffer, SAMPLE_RATE);
	return { pitch, shown: scopeWindow(buffer, SAMPLE_RATE, pitch?.period ?? null, cycles) };
}
