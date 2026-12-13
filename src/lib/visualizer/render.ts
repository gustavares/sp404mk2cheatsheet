/**
 * Canvas 2D drawing for the Visualizer's views (scope, spectrum, spectrogram, stereo), ported from
 * the S-1 cheat sheet. Everything is drawn in device pixels (canvas size = CSS size ×
 * devicePixelRatio) so lines and text stay crisp on HiDPI screens; the primitives live in draw.ts.
 */
import { buildColormap, logFrequency, logPosition, sampleAt } from './dsp.js';
import {
	C,
	alpha,
	chipText,
	font,
	glowStroke,
	label,
	line,
	MINUS,
	roundRect,
	type Surface
} from './draw.js';
import { stereoStats, vectorscopePoints, type StereoStats } from './stereo.js';

export type { Surface } from './draw.js';

const BG = C.bg;
const GRID_MINOR = C.gridMinor;
const GRID_MAJOR = C.gridMajor;
const AXIS = C.axis;
const TRACE_GLOW = 'rgba(74, 222, 128, 0.09)';
const TRACE_HALO = 'rgba(74, 222, 128, 0.24)';
const TRACE_CORE = 'rgba(209, 250, 229, 0.96)';
const HARMONIC = 'rgba(74, 222, 128, 0.85)';

export const SPECTRUM_MIN_HZ = 20;
export const SPECTRUM_MAX_HZ = 20000;

/** Spectrogram colour map: night → violet → red → orange → amber → warm white. */
export const SPECTROGRAM_LUT = buildColormap([
	[0, [6, 8, 11]],
	[0.18, [33, 17, 66]],
	[0.38, [96, 32, 112]],
	[0.56, [196, 45, 62]],
	[0.72, [234, 88, 12]],
	[0.87, [251, 191, 36]],
	[1, [255, 247, 237]]
]);

export interface ScopeFrame {
	samples: Float32Array;
	/** Fractional start index (from the trigger). */
	start: number;
	/** Number of samples across the screen. */
	span: number;
	/** Vertical gain applied to the samples (auto-scale). */
	gain: number;
	/** Number of whole cycles shown when locked (draws cycle boundaries), else 0. */
	cycles: number;
}

/**
 * The live trace across `width` pixel columns, `y` mapping a sample value to a pixel row: one point
 * per column (interpolated) for sparse spans, else each column's min and max, so a narrow spike
 * such as a drum transient isn't lost.
 */
export function tracePath(
	samples: Float32Array,
	start: number,
	span: number,
	width: number,
	y: (v: number) => number
): Path2D {
	const path = new Path2D();
	const perPixel = span / width;
	if (perPixel <= 1.5) {
		for (let x = 0; x <= width; x++) {
			const py = y(sampleAt(samples, start + x * perPixel));
			if (x === 0) path.moveTo(x, py);
			else path.lineTo(x, py);
		}
	} else {
		// Dense spans: draw each column's min/max envelope so nothing aliases away.
		for (let x = 0; x < width; x++) {
			const i0 = Math.floor(start + x * perPixel);
			const i1 = Math.min(samples.length - 1, Math.floor(start + (x + 1) * perPixel));
			let lo = Infinity;
			let hi = -Infinity;
			for (let i = i0; i <= i1; i++) {
				const v = samples[i];
				if (v < lo) lo = v;
				if (v > hi) hi = v;
			}
			if (x === 0) path.moveTo(x, y(hi));
			else path.lineTo(x, y(hi));
			path.lineTo(x + 0.5, y(lo));
		}
	}
	return path;
}

export function drawScope(s: Surface, frame: ScopeFrame) {
	const { ctx, width: w, height: h, dpr } = s;
	ctx.fillStyle = BG;
	ctx.fillRect(0, 0, w, h);
	ctx.lineWidth = Math.max(1, Math.round(dpr));

	// 10 × 8 divisions with a brighter zero line, like a bench oscilloscope.
	for (let i = 1; i < 10; i++) {
		const x = Math.round((i * w) / 10) + 0.5;
		line(s, x, 0, x, h, GRID_MINOR);
	}
	for (let j = 1; j < 8; j++) {
		const y = Math.round((j * h) / 8) + 0.5;
		line(s, 0, y, w, y, j === 4 ? AXIS : GRID_MINOR);
	}
	for (let i = 0; i <= 50; i++) {
		const x = Math.round((i * w) / 50) + 0.5;
		line(s, x, h / 2 - 3 * dpr, x, h / 2 + 3 * dpr, GRID_MAJOR);
	}

	// Cycle boundaries help count periods.
	if (frame.cycles > 1) {
		ctx.save();
		ctx.setLineDash([4 * dpr, 5 * dpr]);
		for (let k = 1; k < frame.cycles; k++) {
			const x = Math.round((k * w) / frame.cycles) + 0.5;
			line(s, x, 0, x, h, 'rgba(74, 222, 128, 0.22)');
		}
		ctx.restore();
	}

	const { samples, start, span, gain } = frame;
	const mid = h / 2;
	const amp = h * 0.42 * gain;
	const clampY = (v: number) => Math.max(dpr, Math.min(h - dpr, mid - v * amp));
	glowStroke(s, tracePath(samples, start, span, w, clampY), TRACE_GLOW, TRACE_HALO, TRACE_CORE);
}

/** Per-column state kept between frames for the spectrum's smoothing and peak hold. */
export interface SpectrumState {
	smoothed: Float32Array;
	peaks: Float32Array;
}

export function createSpectrumState(width: number, floor: number): SpectrumState {
	return {
		smoothed: new Float32Array(width).fill(floor),
		peaks: new Float32Array(width).fill(floor)
	};
}

/** dB value for the band [fa, fb]: interpolated when narrower than a bin, else the band's maximum. */
function bandLevel(db: Float32Array, binHz: number, fa: number, fb: number): number {
	const ba = fa / binHz;
	const bb = fb / binHz;
	if (bb - ba < 1) {
		const c = (ba + bb) / 2;
		const i = Math.min(db.length - 2, Math.floor(c));
		return db[i] + (db[i + 1] - db[i]) * (c - i);
	}
	let v = -Infinity;
	const end = Math.min(db.length, Math.ceil(bb));
	for (let i = Math.floor(ba); i < end; i++) if (db[i] > v) v = db[i];
	return v;
}

function frequencyLabel(f: number): string {
	return f >= 1000 ? `${f / 1000}k` : String(f);
}

const MINOR_FREQS: number[] = [];
for (const decade of [10, 100, 1000, 10000]) {
	for (let m = 1; m < 10; m++) MINOR_FREQS.push(decade * m);
}
const LABEL_FREQS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];

export interface SpectrumFrame {
	db: Float32Array;
	binHz: number;
	minDb: number;
	maxDb: number;
	maxHz: number;
	/** Detected fundamental, to mark it and its harmonics. */
	pitch: number | null;
}

export function drawSpectrum(s: Surface, frame: SpectrumFrame, state: SpectrumState) {
	const { ctx, width: w, height: h, dpr } = s;
	const { db, binHz, minDb, maxDb, maxHz, pitch } = frame;
	const fMax = Math.min(SPECTRUM_MAX_HZ, maxHz);
	ctx.fillStyle = BG;
	ctx.fillRect(0, 0, w, h);
	ctx.lineWidth = Math.max(1, Math.round(dpr));

	const xOf = (f: number) => logPosition(f, SPECTRUM_MIN_HZ, fMax) * w;
	const yOf = (v: number) =>
		h - ((Math.max(minDb, Math.min(maxDb, v)) - minDb) / (maxDb - minDb)) * h;

	for (const f of MINOR_FREQS) {
		if (f < SPECTRUM_MIN_HZ || f > fMax) continue;
		const x = Math.round(xOf(f)) + 0.5;
		const major = f === 100 || f === 1000 || f === 10000;
		line(s, x, 0, x, h, major ? GRID_MAJOR : GRID_MINOR);
	}
	for (let v = Math.ceil(minDb / 10) * 10; v <= maxDb; v += 10) {
		const y = Math.round(yOf(v)) + 0.5;
		line(s, 0, y, w, y, v % 20 === 0 ? GRID_MAJOR : GRID_MINOR);
	}

	// Per-column level: fast attack, gentle release, plus a slowly falling peak hold.
	const { smoothed, peaks } = state;
	for (let x = 0; x < w; x++) {
		const fa = logFrequency(x / w, SPECTRUM_MIN_HZ, fMax);
		const fb = logFrequency((x + 1) / w, SPECTRUM_MIN_HZ, fMax);
		// The analyser reports silent bins as −Infinity: hold them at the floor, or the smoothing
		// would compute −∞ − −∞ = NaN and the column would never draw again.
		const level = bandLevel(db, binHz, fa, fb);
		const v = Number.isFinite(level) ? level : minDb;
		const prev = Number.isFinite(smoothed[x]) ? smoothed[x] : minDb;
		smoothed[x] = v > prev ? v : prev + (v - prev) * 0.22;
		peaks[x] = Math.max(peaks[x] - 0.45, smoothed[x]);
	}

	const outline = new Path2D();
	const area = new Path2D();
	area.moveTo(0, h);
	for (let x = 0; x < w; x++) {
		const y = yOf(smoothed[x]);
		if (x === 0) outline.moveTo(x, y);
		else outline.lineTo(x, y);
		area.lineTo(x, y);
	}
	area.lineTo(w, h);
	area.closePath();
	const fill = ctx.createLinearGradient(0, 0, 0, h);
	fill.addColorStop(0, 'rgba(251, 146, 60, 0.55)');
	fill.addColorStop(0.55, 'rgba(234, 88, 12, 0.22)');
	fill.addColorStop(1, 'rgba(234, 88, 12, 0.03)');
	ctx.fillStyle = fill;
	ctx.fill(area);

	const peakPath = new Path2D();
	for (let x = 0; x < w; x++) {
		const y = yOf(peaks[x]);
		if (x === 0) peakPath.moveTo(x, y);
		else peakPath.lineTo(x, y);
	}
	ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
	ctx.lineWidth = dpr;
	ctx.stroke(peakPath);
	glowStroke(
		s,
		outline,
		'rgba(249, 115, 22, 0.1)',
		'rgba(249, 115, 22, 0.28)',
		'rgba(254, 215, 170, 0.95)'
	);

	// Fundamental and harmonics of a pitched sound, such as a chopped vocal or a bass line.
	if (pitch) {
		ctx.font = font(dpr, 10);
		ctx.textAlign = 'center';
		for (let k = 1; k <= 16; k++) {
			const f = pitch * k;
			if (f > fMax) break;
			const x = Math.round(xOf(f)) + 0.5;
			ctx.fillStyle = HARMONIC;
			ctx.beginPath();
			ctx.moveTo(x - 4 * dpr, 0);
			ctx.lineTo(x + 4 * dpr, 0);
			ctx.lineTo(x, 6 * dpr);
			ctx.closePath();
			ctx.fill();
			if (k === 1) {
				ctx.save();
				ctx.setLineDash([3 * dpr, 4 * dpr]);
				line(s, x, 6 * dpr, x, h, 'rgba(74, 222, 128, 0.35)');
				ctx.restore();
			}
			if (k <= 8) ctx.fillText(k === 1 ? 'f₀' : String(k), x, 18 * dpr);
		}
	}

	ctx.font = font(dpr);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	for (const f of LABEL_FREQS) {
		if (f > fMax) continue;
		chipText(s, frequencyLabel(f), xOf(f), h - 10 * dpr, 'center');
	}
	for (let v = Math.ceil(minDb / 20) * 20; v < maxDb; v += 20) {
		if (v <= minDb) continue;
		chipText(s, `${String(v).replace('-', MINUS)} dB`, 8 * dpr, yOf(v) - 9 * dpr, 'left');
	}
	ctx.textBaseline = 'alphabetic';
}

/** Off-screen history canvas that scrolls left as new columns arrive. */
export interface SpectrogramState {
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	column: ImageData;
}

export function createSpectrogramState(
	width: number,
	height: number,
	shift: number
): SpectrogramState | null {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.fillStyle = BG;
	ctx.fillRect(0, 0, width, height);
	return { canvas, ctx, column: ctx.createImageData(shift, height) };
}

export function drawSpectrogram(s: Surface, frame: SpectrumFrame, state: SpectrogramState) {
	const { ctx, width: w, height: h, dpr } = s;
	const { db, binHz, minDb, maxDb, maxHz } = frame;
	const fMax = Math.min(SPECTRUM_MAX_HZ, maxHz);
	const hist = state.ctx;
	const shift = state.column.width;

	// Scroll the history left, then paint the newest column(s) at the right edge.
	hist.globalCompositeOperation = 'copy';
	hist.drawImage(state.canvas, -shift, 0);
	hist.globalCompositeOperation = 'source-over';
	const data = state.column.data;
	const rows = state.column.height;
	for (let y = 0; y < rows; y++) {
		const fa = logFrequency(1 - (y + 1) / rows, SPECTRUM_MIN_HZ, fMax);
		const fb = logFrequency(1 - y / rows, SPECTRUM_MIN_HZ, fMax);
		const t = (bandLevel(db, binHz, fa, fb) - minDb) / (maxDb - minDb);
		const idx = Math.round(Math.max(0, Math.min(1, t)) * 255) * 4;
		for (let sx = 0; sx < shift; sx++) {
			const o = (y * shift + sx) * 4;
			data[o] = SPECTROGRAM_LUT[idx];
			data[o + 1] = SPECTROGRAM_LUT[idx + 1];
			data[o + 2] = SPECTROGRAM_LUT[idx + 2];
			data[o + 3] = 255;
		}
	}
	hist.putImageData(state.column, state.canvas.width - shift, 0);

	ctx.drawImage(state.canvas, 0, 0, w, h);
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	ctx.font = font(dpr);
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	// 10k is left out: the pitch readout sits in that corner.
	for (const f of [50, 100, 200, 500, 1000, 2000, 5000]) {
		if (f > fMax) continue;
		const y = Math.round(h - logPosition(f, SPECTRUM_MIN_HZ, fMax) * h) + 0.5;
		line(s, 0, y, 10 * dpr, y, 'rgba(226, 232, 240, 0.55)');
		chipText(s, frequencyLabel(f), 16 * dpr, y, 'left');
	}
	ctx.textBaseline = 'alphabetic';
}

/** The goniometer's fading trace, its auto gain and the latest measurements, kept between frames. */
export interface StereoState {
	persist: HTMLCanvasElement | null;
	gain: number;
	stats: StereoStats | null;
}

export const createStereoState = (): StereoState => ({ persist: null, gain: 2, stats: null });

export interface StereoFrame {
	l: Float32Array;
	r: Float32Array;
}

/** The goniometer: a square of size `size` at (x, y), with `why` in the middle when there's no data. */
function goniometer(
	s: Surface,
	stereo: StereoFrame | null,
	why: string,
	st: StereoState,
	x: number,
	y: number,
	size: number
) {
	const { ctx, dpr } = s;
	const px = Math.max(16, Math.round(size));
	if (!st.persist || st.persist.width !== px) {
		st.persist = document.createElement('canvas');
		st.persist.width = px;
		st.persist.height = px;
	}
	const sc = st.persist.getContext('2d');
	if (!sc) return;
	// Persistence: fade the last frames, then add this one.
	sc.globalCompositeOperation = 'source-over';
	sc.fillStyle = 'rgba(6, 8, 11, 0.28)';
	sc.fillRect(0, 0, px, px);
	if (stereo) {
		const pts = vectorscopePoints(stereo.l, stereo.r, 1024);
		let peak = 0;
		for (let i = 0; i < pts.length; i++) peak = Math.max(peak, Math.abs(pts[i]));
		const target = peak > 1e-4 ? Math.min(40, 0.9 / peak) : st.gain;
		st.gain += (target - st.gain) * 0.1;
		const half = px / 2;
		sc.globalCompositeOperation = 'lighter';
		sc.strokeStyle = alpha(C.audio, 0.55);
		sc.lineWidth = Math.max(1, dpr * 0.9);
		sc.beginPath();
		for (let i = 0; i < pts.length; i += 2) {
			const qx = half + pts[i] * st.gain * half;
			const qy = half - pts[i + 1] * st.gain * half;
			if (i === 0) sc.moveTo(qx, qy);
			else sc.lineTo(qx, qy);
		}
		sc.stroke();
		st.stats = stereoStats(stereo.l, stereo.r);
	} else {
		st.stats = null;
	}
	ctx.fillStyle = '#040608';
	ctx.fill(roundRect(x, y, size, size, 8 * dpr));
	ctx.save();
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	const c = { x: x + size / 2, y: y + size / 2 };
	line(s, c.x, y + 6 * dpr, c.x, y + size - 6 * dpr, C.gridMajor);
	line(s, x + 6 * dpr, c.y, x + size - 6 * dpr, c.y, C.gridMinor);
	line(s, x + size * 0.15, y + size * 0.15, x + size * 0.85, y + size * 0.85, C.gridMinor);
	line(s, x + size * 0.85, y + size * 0.15, x + size * 0.15, y + size * 0.85, C.gridMinor);
	ctx.restore();
	ctx.drawImage(st.persist, x, y, size, size);
	label(s, 'L', x + size * 0.12, y + size * 0.12, C.textDim, 'center', 9, 700);
	label(s, 'R', x + size * 0.88, y + size * 0.12, C.textDim, 'center', 9, 700);
	label(s, 'M', c.x + 8 * dpr, y + 10 * dpr, C.textDim, 'left', 9);
	if (!stereo && why) {
		ctx.font = font(dpr, 9.5);
		chipText(s, why, c.x, c.y, 'center', C.textDim);
	}
}

/** A −1…1 meter with a marker (correlation, balance) and three labels under it. */
function meter(
	s: Surface,
	x: number,
	y: number,
	w: number,
	value: number | null,
	left: string,
	middle: string,
	right: string
) {
	const { ctx, dpr } = s;
	const h = 5 * dpr;
	ctx.fillStyle = alpha(C.unknown, 0.2);
	ctx.fill(roundRect(x, y, w, h, h / 2));
	line(s, x + w / 2, y - 2 * dpr, x + w / 2, y + h + 2 * dpr, C.axis);
	if (value !== null && Number.isFinite(value)) {
		const mx = x + ((Math.max(-1, Math.min(1, value)) + 1) / 2) * w;
		ctx.fillStyle = C.audio;
		ctx.fill(roundRect(mx - 2 * dpr, y - 3 * dpr, 4 * dpr, h + 6 * dpr, 2 * dpr));
	}
	scaleLabels(s, x, y + h + 9 * dpr, w, left, middle, right);
}

/** Labels under a bar at its ends and middle; the middle one only where it clears both ends. */
function scaleLabels(
	s: Surface,
	x: number,
	y: number,
	w: number,
	left: string,
	middle: string,
	right: string
) {
	const { ctx, dpr } = s;
	label(s, left, x, y, C.textDim, 'left', 8.5);
	label(s, right, x + w, y, C.textDim, 'right', 8.5);
	ctx.save();
	ctx.font = font(dpr, 8.5);
	const half = ctx.measureText(middle).width / 2;
	const fits =
		x + ctx.measureText(left).width + 6 * dpr < x + w / 2 - half &&
		x + w / 2 + half < x + w - ctx.measureText(right).width - 6 * dpr;
	ctx.restore();
	if (fits) label(s, middle, x + w / 2, y, C.textDim, 'center', 8.5);
}

const signed = (v: number) => `${v < 0 ? MINUS : '+'}${Math.abs(v).toFixed(2)}`;

/**
 * Stereo view: a goniometer (vectorscope) on the left, and the correlation, balance and width
 * measured from the same samples on the right. `why` explains an empty goniometer.
 */
export function drawStereo(s: Surface, stereo: StereoFrame | null, why: string, st: StereoState) {
	const { ctx, dpr } = s;
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, s.width, s.height);
	const m = 10 * dpr;
	const size = Math.max(16 * dpr, Math.min(s.height - 2 * m, s.width * 0.45));
	goniometer(s, stereo, why, st, m, (s.height - size) / 2, size);

	const x = m + size + 18 * dpr;
	const w = s.width - x - m;
	if (w < 40 * dpr) return;
	const stats = st.stats;
	const row = 44 * dpr;
	let y = Math.max(m, (s.height - 3 * row) / 2) + 6 * dpr;

	const correlation = stats && Number.isFinite(stats.correlation) ? stats.correlation : null;
	label(
		s,
		`correlation ${correlation === null ? '—' : signed(correlation)}`,
		x,
		y,
		C.text,
		'left',
		9.5
	);
	meter(s, x, y + 12 * dpr, w, correlation, `${MINUS}1`, '0', '+1');
	y += row;

	const balance = stats ? stats.balance : null;
	const side = balance === null ? '' : balance < -0.02 ? 'L ' : balance > 0.02 ? 'R ' : '';
	label(
		s,
		`balance ${balance === null ? '—' : `${side}${Math.abs(Math.round(balance * 100))}%`}`,
		x,
		y,
		C.text,
		'left',
		9.5
	);
	meter(s, x, y + 12 * dpr, w, balance, 'L', 'C', 'R');
	y += row;

	label(s, `width ${stats ? `${Math.round(stats.width * 100)}%` : '—'}`, x, y, C.text, 'left', 9.5);
	const bar = 5 * dpr;
	ctx.fillStyle = alpha(C.unknown, 0.2);
	ctx.fill(roundRect(x, y + 12 * dpr, w, bar, bar / 2));
	if (stats) {
		ctx.fillStyle = alpha(C.audio, 0.8);
		ctx.fill(roundRect(x, y + 12 * dpr, Math.max(bar, stats.width * w), bar, bar / 2));
	}
	scaleLabels(s, x, y + 12 * dpr + bar + 9 * dpr, w, 'mono', 'wide', 'out of phase');
}
