/**
 * Shared Canvas 2D drawing for the Visualizer's views, ported from the S-1 cheat sheet: the
 * bench-instrument palette, the phosphor glow stroke and labels on dark chips. Everything is in
 * device pixels: a Surface is the canvas size × devicePixelRatio, and sizes given in CSS pixels
 * are multiplied by `dpr`.
 */

export interface Surface {
	ctx: CanvasRenderingContext2D;
	width: number;
	height: number;
	dpr: number;
}

/** The palette. AUDIO green = measured from the input; UNKNOWN slate = nothing to show yet. */
export const C = {
	bg: '#06080b',
	gridMinor: 'rgba(148, 163, 184, 0.07)',
	gridMajor: 'rgba(148, 163, 184, 0.15)',
	axis: 'rgba(148, 163, 184, 0.3)',
	text: 'rgba(226, 232, 240, 0.85)',
	textDim: 'rgba(148, 163, 184, 0.75)',
	audio: '#4ade80',
	unknown: '#64748b'
} as const;

export const MINUS = '−';

export const font = (dpr: number, size = 10.5, weight = 400) =>
	`${weight} ${Math.round(size * dpr)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

/** A colour (#rrggbb, or rgb()/rgba()) at opacity `a`. */
export function alpha(color: string, a: number): string {
	const fn = /^rgba?\(([^)]+)\)$/.exec(color);
	if (fn) {
		const [r, g, b] = fn[1].split(',').map((part) => part.trim());
		return `rgba(${r}, ${g}, ${b}, ${a})`;
	}
	const n = Number.parseInt(color.slice(1), 16);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function line(s: Surface, x1: number, y1: number, x2: number, y2: number, style: string) {
	const { ctx } = s;
	ctx.strokeStyle = style;
	ctx.beginPath();
	ctx.moveTo(x1, y1);
	ctx.lineTo(x2, y2);
	ctx.stroke();
}

/** Strokes a path three times (wide glow, halo, bright core) for a phosphor look. */
export function glowStroke(s: Surface, path: Path2D, glow: string, halo: string, core: string) {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.globalCompositeOperation = 'lighter';
	ctx.strokeStyle = glow;
	ctx.lineWidth = 9 * dpr;
	ctx.stroke(path);
	ctx.strokeStyle = halo;
	ctx.lineWidth = 3.6 * dpr;
	ctx.stroke(path);
	ctx.globalCompositeOperation = 'source-over';
	ctx.strokeStyle = core;
	ctx.lineWidth = 1.4 * dpr;
	ctx.stroke(path);
	ctx.restore();
}

/** Text with a translucent dark chip behind it, so labels stay readable over bright data. */
export function chipText(
	s: Surface,
	text: string,
	x: number,
	y: number,
	align: 'left' | 'center' | 'right' = 'left',
	color: string = C.text
) {
	const { ctx, dpr } = s;
	const tw = ctx.measureText(text).width;
	const left = align === 'center' ? x - tw / 2 : align === 'right' ? x - tw : x;
	ctx.save();
	ctx.textBaseline = 'middle';
	ctx.fillStyle = 'rgba(6, 8, 11, 0.66)';
	ctx.fillRect(left - 3 * dpr, y - 7 * dpr, tw + 6 * dpr, 14 * dpr);
	ctx.fillStyle = color;
	ctx.textAlign = 'left';
	ctx.fillText(text, left, y);
	ctx.restore();
}

/** A plain label (no chip). */
export function label(
	s: Surface,
	text: string,
	x: number,
	y: number,
	color: string = C.textDim,
	align: CanvasTextAlign = 'left',
	size = 10,
	weight = 400
) {
	const { ctx, dpr } = s;
	ctx.save();
	ctx.font = font(dpr, size, weight);
	ctx.textAlign = align;
	ctx.textBaseline = 'middle';
	ctx.fillStyle = color;
	ctx.fillText(text, x, y);
	ctx.restore();
}

/** Rounded rectangle path. */
export function roundRect(x: number, y: number, w: number, h: number, r: number): Path2D {
	const p = new Path2D();
	const rr = Math.max(0, Math.min(r, w / 2, h / 2));
	p.moveTo(x + rr, y);
	p.arcTo(x + w, y, x + w, y + h, rr);
	p.arcTo(x + w, y + h, x, y + h, rr);
	p.arcTo(x, y + h, x, y, rr);
	p.arcTo(x, y, x + w, y, rr);
	p.closePath();
	return p;
}
