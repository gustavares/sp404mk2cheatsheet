/**
 * What the oscilloscope shows, as pure functions the Visualizer and the unit tests share (ported
 * from the S-1 cheat sheet):
 * - `scopeWindow`: the samples the scope draws: whole cycles from a rising zero crossing of the
 *   detected fundamental (locked), or 20 ms free-running;
 * - `autoGainTarget`, `tooQuiet` and `SignalWatch`: the scope's auto gain, the quiet-input hint,
 *   and when the scope may say "No signal".
 */
import { findTrigger } from './dsp.js';

/** Span shown while no pitch is found (free-run), in seconds. */
export const FREE_RUN_SECONDS = 0.02;
/** Share of the half-height the auto gain scales the live trace's peak to. */
export const GAIN_TARGET = 0.9;
/** The most the auto gain scales a quiet input up by. */
export const MAX_GAIN = 16;
/** Peak level (about −56 dBFS) under which the input counts as silent. */
export const QUIET_PEAK = 0.0015;
/** Silent for this long before the scope says "No signal". */
export const QUIET_AFTER_MS = 1500;

export interface ScopeWindow {
	/** Fractional sample index of the left edge. */
	start: number;
	/** Samples across the screen. */
	span: number;
	/** Whole cycles across the screen when locked, else 0. */
	cycles: number;
	/** The left edge sits on a rising zero crossing of the detected fundamental. */
	locked: boolean;
}

/**
 * The window the scope draws from `samples`: `cycles` whole periods of the detected fundamental
 * (fewer if the buffer is short), starting on its rising zero crossing, the newest that fits.
 * Without a period it free-runs over 20 ms.
 */
export function scopeWindow(
	samples: Float32Array,
	sampleRate: number,
	period: number | null,
	cycles: number
): ScopeWindow {
	let span = Math.round(sampleRate * FREE_RUN_SECONDS);
	let shown = 0;
	if (period) {
		const fit = Math.max(1, Math.floor((samples.length - 2) / period) - 1);
		shown = Math.min(cycles, fit);
		span = shown * period;
	}
	const trigger = findTrigger(samples, span, period);
	return {
		start: trigger.start,
		span,
		cycles: trigger.locked ? shown : 0,
		locked: trigger.locked
	};
}

/**
 * Display gain the scope eases towards for a window peaking at `peak`: GAIN_TARGET ÷ peak, kept
 * between ×1 and ×MAX_GAIN. Near silence it holds `current`.
 */
export function autoGainTarget(peak: number, current: number): number {
	return peak > 1e-4 ? Math.min(MAX_GAIN, Math.max(1, GAIN_TARGET / peak)) : current;
}

/**
 * True when a sound peaks too low for the auto gain to draw it at even half its usual height (about
 * −31 dBFS): worth suggesting more level, because a tiny trace is hard to read.
 */
export function tooQuiet(peak: number): boolean {
	return peak * MAX_GAIN < GAIN_TARGET / 2;
}

/**
 * When the scope may say "No signal": after QUIET_AFTER_MS with neither a peak above QUIET_PEAK
 * nor a detected pitch. The pitch detector hears a steady note down to about −80 dBFS and the auto
 * gain scales it up, so a quiet note can be locked on screen while its peak stays under QUIET_PEAK.
 * A detected pitch therefore counts as a signal, and the Visualizer never shows the hint while the
 * scope is locked.
 */
export class SignalWatch {
	#heardAt: number;

	constructor(now: number) {
		this.#heardAt = now;
	}

	/** Call once per frame with the newest peak level and whether a pitch is detected. */
	hear(now: number, peak: number, pitched: boolean) {
		if (pitched || peak > QUIET_PEAK) this.#heardAt = now;
	}

	/** True once nothing has been heard for QUIET_AFTER_MS. */
	silent(now: number): boolean {
		return now - this.#heardAt > QUIET_AFTER_MS;
	}
}
