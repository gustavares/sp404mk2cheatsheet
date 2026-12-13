/**
 * Jam recorder: records the SP's USB audio (the input the Visualizer and the lessons listen to,
 * browser processing off) through the audio store's capture tap, which is never routed to the
 * speakers. Monitor doesn't change what's recorded: it's a separate branch off the input. Ported
 * from the S-1 cheat sheet's recorder with a two-hour cap, long enough for a DJ practice set: each
 * block is encoded as 24-bit WAV as it arrives (recorder/wav.ts), so memory holds the take's WAV
 * data rather than its float samples, and Stop has no hour of audio to encode. Takes are kept in
 * IndexedDB. Recording carries on while the panel is hidden or another page of the site is open,
 * and the browser asks before the tab closes on a take.
 */
import type { AudioCapture } from '#lib/audio/capture.js';
import { PeakBuckets, reducePeaks } from '#lib/recorder/peaks.js';
import { deleteTake, listTakes, saveTake, type Take } from '#lib/recorder/takes.js';
import { WavWriter } from '#lib/recorder/wav.js';
import { audioStore } from '#lib/stores/audio.svelte.js';

/** Longest take: two hours, about 2 GB of 48 kHz stereo WAV. */
export const MAX_SECONDS = 2 * 60 * 60;
/** Frames per point of the live waveform. */
const LIVE_BUCKET = 256;
/** Points kept for the live waveform (about 10 s at 48 kHz). */
const LIVE_POINTS = 1900;
/** Points of a take's waveform. */
const PEAK_POINTS = 1200;
/** Frames per point of a take's waveform when it starts (it doubles as the take grows). */
const PEAK_BUCKET = 8;

export interface TakeView extends Take {
	/** Object URL of the WAV, for playback and download. */
	url: string;
}

/** One take in progress. Its last blocks still arrive after Stop, until the tap has flushed. */
interface Recording {
	sampleRate: number;
	startedAt: number;
	/** Made with the first block, which says how many channels the input has. */
	writer: WavWriter | null;
	peaks: PeakBuckets;
}

class RecorderStore {
	recording = $state(false);
	/** Finishing a take (saving it). */
	busy = $state(false);
	elapsed = $state(0);
	/** Peak of the latest block, 0–1. */
	level = $state(0);
	clipped = $state(false);
	message = $state('');
	takes = $state.raw<TakeView[]>([]);
	/** false when the browser won't store takes: they last until the tab closes. */
	persistent = $state(true);
	loaded = $state(false);

	#capture: AudioCapture | null = null;
	#take: Recording | null = null;
	#live = new PeakBuckets(LIVE_BUCKET, { keep: LIVE_POINTS });
	#starting = false;
	#watch: ReturnType<typeof setInterval> | undefined;

	/** Live waveform: min/max pairs of the newest audio (read by the canvas, not reactive). */
	get live(): number[] {
		return this.#live.pairs;
	}

	async load() {
		if (this.loaded) return;
		this.loaded = true;
		try {
			const stored = await listTakes();
			this.takes = stored.map((t) => ({ ...t, url: URL.createObjectURL(t.wav) }));
		} catch {
			this.persistent = false;
		}
	}

	async start() {
		if (this.recording || this.busy || this.#starting) return;
		this.message = '';
		if (audioStore.status !== 'running') {
			this.message = 'Press Listen to the SP first: the recorder uses its audio input.';
			return;
		}
		const take: Recording = {
			sampleRate: audioStore.sampleRate,
			startedAt: Date.now(),
			writer: null,
			peaks: new PeakBuckets(PEAK_BUCKET, { limit: PEAK_POINTS })
		};
		this.#starting = true;
		const capture = await audioStore
			.startCapture({ onBlock: (block) => this.#onBlock(take, block) })
			.finally(() => (this.#starting = false));
		if (!capture) {
			this.message = 'Couldn’t start recording the audio input. Stop listening, then listen again.';
			return;
		}
		this.#capture = capture;
		this.#take = take;
		this.#live = new PeakBuckets(LIVE_BUCKET, { keep: LIVE_POINTS });
		this.elapsed = 0;
		this.level = 0;
		this.clipped = false;
		this.recording = true;
		// Stop cleanly if the input goes away (Stop listening, cable pulled).
		this.#watch = setInterval(() => {
			if (this.recording && (audioStore.status !== 'running' || capture.ended)) {
				void this.stop('The audio input stopped, so the take was saved up to that point.');
			}
		}, 250);
		window.addEventListener?.('beforeunload', this.#onBeforeUnload);
	}

	async stop(note = '') {
		const capture = this.#capture;
		const take = this.#take;
		if (!this.recording || !capture || !take) return;
		this.recording = false;
		this.level = 0;
		this.#capture = null;
		this.#take = null;
		clearInterval(this.#watch);
		window.removeEventListener?.('beforeunload', this.#onBeforeUnload);
		this.busy = true;
		try {
			await capture.stop();
			const writer = take.writer;
			if (!writer || writer.frames < writer.sampleRate * 0.2) {
				this.message = 'That take was too short to keep.';
				return;
			}
			const wav = writer.finish();
			const saved: Take = {
				id: `take-${take.startedAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
				name: this.#nextName(),
				createdAt: take.startedAt,
				duration: writer.frames / writer.sampleRate,
				sampleRate: writer.sampleRate,
				channelCount: writer.channelCount,
				peaks: reducePeaks(take.peaks.finish(), PEAK_POINTS),
				wav
			};
			if (this.persistent) {
				try {
					await saveTake(saved);
				} catch {
					this.persistent = false;
					note ||=
						'The browser wouldn’t store this take (storage full?), so download it before closing the tab.';
				}
			}
			this.takes = [{ ...saved, url: URL.createObjectURL(wav) }, ...this.takes];
			this.message =
				note ||
				`Saved “${saved.name}” (${formatDuration(saved.duration)}, ${formatSize(wav.size)}).`;
		} finally {
			this.busy = false;
		}
	}

	async remove(id: string) {
		const take = this.takes.find((t) => t.id === id);
		if (!take) return;
		this.takes = this.takes.filter((t) => t.id !== id);
		URL.revokeObjectURL(take.url);
		// Also after a take couldn't be stored: the ones stored before it still take up room.
		await deleteTake(id).catch(() => undefined);
	}

	/** "Jam N", one past the highest in the list, so a name never repeats after a delete. */
	#nextName(): string {
		const numbers = this.takes.map((take) => Number(/^Jam (\d+)$/.exec(take.name)?.[1] ?? 0));
		return `Jam ${Math.max(0, ...numbers) + 1}`;
	}

	#onBlock(take: Recording, block: Float32Array[]) {
		const writer = (take.writer ??= new WavWriter(take.sampleRate, block.length, {
			maxFrames: MAX_SECONDS * take.sampleRate
		}));
		const frames = writer.write(block);
		const kept = frames < (block[0]?.length ?? 0) ? block.map((c) => c.subarray(0, frames)) : block;
		take.peaks.add(kept);
		if (take !== this.#take) return;
		const peak = this.#live.add(kept);
		this.elapsed = writer.frames / writer.sampleRate;
		this.level = peak;
		if (peak >= 0.999) this.clipped = true;
		if (writer.full) {
			void this.stop(`Stopped at the ${formatDuration(this.elapsed)} limit; the take was saved.`);
		}
	}

	#onBeforeUnload = (event: BeforeUnloadEvent) => {
		event.preventDefault();
	};
}

/** m:ss.s, or h:mm:ss from an hour on. Never rounds up to a second that hasn't passed. */
export function formatDuration(seconds: number): string {
	const tenths = Math.floor(Math.max(0, seconds) * 10 + 1e-6);
	const whole = Math.floor(tenths / 10);
	const pad = (n: number) => String(n).padStart(2, '0');
	if (whole >= 3600) {
		return `${Math.floor(whole / 3600)}:${pad(Math.floor((whole % 3600) / 60))}:${pad(whole % 60)}`;
	}
	return `${Math.floor(whole / 60)}:${pad(whole % 60)}.${tenths % 10}`;
}

/** MB below a gigabyte, GB from there, with a no-break space so the unit stays with the number. */
export function formatSize(bytes: number): string {
	const mb = bytes / 1048576;
	return mb < 1024 ? `${mb.toFixed(1)}\u00a0MB` : `${(mb / 1024).toFixed(2)}\u00a0GB`;
}

export const recorderStore = new RecorderStore();
