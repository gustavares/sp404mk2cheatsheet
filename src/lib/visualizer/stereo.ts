/**
 * The Stereo view's measurements, ported from the S-1 cheat sheet. Measured from the left and
 * right channels of the SP's USB audio: how wide the mix is, where it leans, and whether the two
 * sides cancel when summed to mono. Nothing here is read from MIDI.
 */

export interface StereoStats {
	rmsL: number;
	rmsR: number;
	/** Correlation of L and R, −1…1 (1 = mono, 0 = unrelated, −1 = out of phase); NaN if silent. */
	correlation: number;
	/** −1 = all left, 0 = centred, 1 = all right. */
	balance: number;
	/** Side ÷ (mid + side) level: 0 = mono, about 0.5 = unrelated channels, 1 = out of phase. */
	width: number;
}

export function stereoStats(l: ArrayLike<number>, r: ArrayLike<number>): StereoStats {
	const n = Math.min(l.length, r.length);
	let sl = 0;
	let sr = 0;
	for (let i = 0; i < n; i++) {
		sl += l[i];
		sr += r[i];
	}
	const ml = n ? sl / n : 0;
	const mr = n ? sr / n : 0;
	let ll = 0;
	let rr = 0;
	let lr = 0;
	let mid = 0;
	let side = 0;
	for (let i = 0; i < n; i++) {
		const a = l[i] - ml;
		const b = r[i] - mr;
		ll += a * a;
		rr += b * b;
		lr += a * b;
		mid += ((a + b) / 2) ** 2;
		side += ((a - b) / 2) ** 2;
	}
	const rmsL = n ? Math.sqrt(ll / n) : 0;
	const rmsR = n ? Math.sqrt(rr / n) : 0;
	const correlation = ll > 1e-12 && rr > 1e-12 ? lr / Math.sqrt(ll * rr) : NaN;
	const balance = rmsL + rmsR > 1e-9 ? (rmsR - rmsL) / (rmsR + rmsL) : 0;
	const m = Math.sqrt(mid);
	const s = Math.sqrt(side);
	return { rmsL, rmsR, correlation, balance, width: m + s > 1e-9 ? s / (m + s) : 0 };
}

/**
 * Goniometer points: `count` (x, y) pairs from the newest samples, rotated 45° so a mono signal
 * stands upright, left-only leans left and out-of-phase lies flat. x = (R − L) / √2,
 * y = (L + R) / √2, scaled by `gain`.
 */
export function vectorscopePoints(
	l: ArrayLike<number>,
	r: ArrayLike<number>,
	count: number,
	gain = 1
): Float32Array {
	const n = Math.min(l.length, r.length, count);
	const out = new Float32Array(n * 2);
	const k = gain / Math.SQRT2;
	for (let i = 0; i < n; i++) {
		const j = Math.min(l.length, r.length) - n + i;
		out[i * 2] = (r[j] - l[j]) * k;
		out[i * 2 + 1] = (l[j] + r[j]) * k;
	}
	return out;
}
