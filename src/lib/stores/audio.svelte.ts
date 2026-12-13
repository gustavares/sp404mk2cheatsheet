/**
 * Opt-in audio input for lesson steps that are waiting to hear the SP, and for the Visualizer.
 *
 * Nothing is requested until `start()` runs from a click. The input feeds AnalyserNodes (the
 * lesson meter's, and the Visualizer's scope, spectrum and left/right pair), and the jam
 * recorder's capture taps while it records (`startCapture`). It reaches the speakers only through
 * Monitor (`setMonitor`, audio/monitor.ts), which is off whenever listening
 * starts and plays only an input named SP-404. Unlike the S-1, the SP can send what the computer
 * plays into it back out of its USB audio (with EXT SOURCE lit, USB In mixes it into the SP's
 * output; manual pp. 103 and 114), so Monitor also stays silent while the computer's sound output
 * is the SP itself, where the browser says so. Echo cancellation, noise suppression, and auto
 * gain are off so the analysers see the SP, not the browser's idea of a phone call.
 */
import { createCapture, type AudioCapture, type CaptureOptions } from '#lib/audio/capture.js';
import { MonitorRoute } from '#lib/audio/monitor.js';
import { sustainedAbove, tempoHint, type LevelSample } from '#lib/sense/level.js';

export type AudioStatus =
	| 'idle'
	| 'requesting'
	| 'running'
	| 'denied'
	| 'no-device'
	| 'disconnected'
	| 'unsupported'
	| 'error';

export interface AudioDeviceInfo {
	deviceId: string;
	label: string;
}

const SP_DEVICE_LABEL = /sp-?\s?404/i;
const FFT = 2048;
/** Time-domain buffer for the oscilloscope and pitch detection (~0.34 s at 48 kHz). */
export const SCOPE_FFT_SIZE = 16384;
/** Frequency analysis for the spectrum and spectrogram (~5.9 Hz bins at 48 kHz). */
export const SPECTRUM_FFT_SIZE = 8192;
export const MIN_DECIBELS = -100;
export const MAX_DECIBELS = -10;

function inputsOf(all: MediaDeviceInfo[]): AudioDeviceInfo[] {
	return all
		.filter(
			(device) =>
				device.kind === 'audioinput' &&
				device.deviceId !== 'default' &&
				device.deviceId !== 'communications'
		)
		.map((device, index) => ({
			deviceId: device.deviceId,
			label: device.label || `Audio input ${index + 1}`
		}));
}

/** Chrome and Edge list the output the computer plays through as "Default - <name>". */
const defaultOutput = (all: MediaDeviceInfo[]) =>
	all.find(
		(device) => device.kind === 'audiooutput' && device.deviceId === 'default' && device.label
	);

class AudioInputStore {
	status = $state<AudioStatus>('idle');
	message = $state('');
	devices = $state<AudioDeviceInfo[]>([]);
	deviceId = $state('');
	deviceLabel = $state('');
	/** 0–1, updated a few times a second. */
	level = $state(0);
	/** True once the signal has stayed above this step's baseline. */
	hot = $state(false);
	/** Bumps when `hot` becomes true, so a lesson notices a new confirmation. */
	confirmSerial = $state(0);
	/** BPM only when recent onsets agree. Otherwise null — no guess. */
	tempoBpm = $state<number | null>(null);
	sampleRate = $state(0);
	/** What the browser reports for the open input (2 for stereo), or 0 when it doesn't say. */
	channelCount = $state(0);
	/**
	 * Monitor: play the SP's input through this computer's audio output. Off whenever listening
	 * starts, since you may already hear the SP on its PHONES or LINE OUT.
	 */
	monitor = $state(false);
	/** The browser names the output it plays through (Chrome and Edge do), so `outputIsSP` holds. */
	outputKnown = $state(false);
	/** The computer's sound output is the SP itself: Monitor stays silent. */
	outputIsSP = $state(false);

	/** Read by the Visualizer every frame (deliberately not reactive). */
	scope: AnalyserNode | null = null;
	spectrum: AnalyserNode | null = null;
	/** Left and right channels on their own, for the stereo view. */
	stereo: { left: AnalyserNode; right: AnalyserNode } | null = null;

	#ctx: AudioContext | null = null;
	#stream: MediaStream | null = null;
	#source: MediaStreamAudioSourceNode | null = null;
	#analyser: AnalyserNode | null = null;
	#splitter: ChannelSplitterNode | null = null;
	/** The input → speakers branch, made the first time Monitor plays. */
	#monitorRoute: MonitorRoute | null = null;
	/** Capture taps currently recording; reconnected when the input changes. */
	#taps: AudioWorkletNode[] = [];
	#timer: ReturnType<typeof setInterval> | null = null;
	#generation = 0;
	#samples: LevelSample[] = [];
	#onsets: number[] = [];
	#above = false;
	#baseline: number | null = null;
	#armedAt = 0;
	#sustainMs = 600;

	get isRunning(): boolean {
		return this.status === 'running';
	}

	get spSelected(): boolean {
		return SP_DEVICE_LABEL.test(this.deviceLabel);
	}

	/** The input is playing through the speakers: Monitor is on, it's the SP, and the output isn't. */
	get monitoring(): boolean {
		return this.monitor && this.status === 'running' && this.spSelected && !this.outputIsSP;
	}

	/**
	 * Ask for the input. Call it from a click so the AudioContext may start.
	 */
	async start() {
		if (this.status === 'requesting' || this.status === 'running') return;
		const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
		if (
			!media?.getUserMedia ||
			typeof AudioContext === 'undefined' ||
			typeof window === 'undefined' ||
			!window.isSecureContext
		) {
			this.status = 'unsupported';
			this.message = 'This browser can’t use an audio input here. Chrome or Edge over HTTPS can.';
			return;
		}

		// Stop drops the context and a later Listen makes a new one, so it also marks this start.
		const ctx = (this.#ctx ??= new AudioContext({ latencyHint: 'interactive' }));
		this.status = 'requesting';
		this.message = 'Waiting for permission to hear the input…';
		media.addEventListener('devicechange', this.#onDeviceChange);

		try {
			const known = await this.#listInputs();
			if (this.#ctx !== ctx) return;
			const sp = known.find((device) => SP_DEVICE_LABEL.test(device.label));
			await this.#openStream(sp?.deviceId);
			if (!sp && this.#ctx === ctx) {
				const listed = await this.#refreshDevices();
				const found = listed.find((device) => SP_DEVICE_LABEL.test(device.label));
				if (found && found.deviceId !== this.deviceId && this.#ctx === ctx) {
					await this.#openStream(found.deviceId);
				}
			}
		} catch (err) {
			if (this.#ctx === ctx) this.#fail(err);
		}
	}

	async selectDevice(deviceId: string) {
		if (!deviceId || this.status === 'idle') return;
		const ctx = this.#ctx;
		try {
			await this.#openStream(deviceId);
		} catch (err) {
			if (this.#ctx === ctx) this.#fail(err);
		}
	}

	/**
	 * Turns Monitor on or off. Call it straight from the click: turning it on resumes the
	 * AudioContext before anything else, while the browser still counts the click as permission to
	 * play sound.
	 */
	setMonitor(on: boolean) {
		const ctx = this.#ctx;
		if (on && ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
			void ctx.resume().catch(() => undefined);
		}
		this.monitor = on;
		this.#routeMonitor();
	}

	/**
	 * Starts recording the raw input for the jam recorder: every channel, no processing, never
	 * routed to the speakers. Taps hang off the input itself, not off Monitor's branch, so a take
	 * holds the input once whether Monitor is on or not. Resolves to null when the input isn't
	 * running. Recording follows the input when you pick another one, and gets nothing more once
	 * listening stops (the capture says it has `ended`).
	 */
	async startCapture(options: CaptureOptions): Promise<AudioCapture | null> {
		const ctx = this.#ctx;
		if (!ctx || this.status !== 'running' || !this.#source) return null;
		try {
			return await createCapture(
				ctx,
				(node) => {
					// Stop came while the tap loaded: it stays off this input and the next one.
					if (this.#ctx !== ctx) return;
					this.#taps = [...this.#taps, node];
					this.#source?.connect(node);
				},
				(node) => {
					this.#taps = this.#taps.filter((tap) => tap !== node);
					try {
						this.#source?.disconnect(node);
					} catch {
						// It was on an earlier input, already disconnected.
					}
				},
				options
			);
		} catch {
			return null;
		}
	}

	/** Call when a lesson step opens, so a loop that is already playing does not confirm itself. */
	arm(sustainMs = 600) {
		this.#sustainMs = sustainMs;
		this.#baseline = null;
		this.#armedAt = performance.now();
		this.#samples = [];
		this.#onsets = [];
		this.#above = false;
		this.hot = false;
		this.tempoBpm = null;
	}

	stop() {
		this.#generation++;
		this.#taps = [];
		this.#monitorRoute?.close();
		this.#monitorRoute = null;
		this.#teardownStream();
		if (typeof navigator !== 'undefined') {
			navigator.mediaDevices?.removeEventListener('devicechange', this.#onDeviceChange);
		}
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
		this.#analyser?.disconnect();
		this.#analyser = null;
		this.scope?.disconnect();
		this.spectrum?.disconnect();
		this.#splitter?.disconnect();
		this.stereo?.left.disconnect();
		this.stereo?.right.disconnect();
		this.scope = null;
		this.spectrum = null;
		this.#splitter = null;
		this.stereo = null;
		if (this.#ctx && this.#ctx.state !== 'closed') void this.#ctx.close();
		this.#ctx = null;
		this.status = 'idle';
		this.message = '';
		this.devices = [];
		this.deviceId = '';
		this.deviceLabel = '';
		this.level = 0;
		this.hot = false;
		this.tempoBpm = null;
		this.sampleRate = 0;
		this.channelCount = 0;
		this.monitor = false;
		this.outputKnown = false;
		this.outputIsSP = false;
	}

	async #openStream(deviceId?: string) {
		const generation = ++this.#generation;
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					echoCancellation: false,
					noiseSuppression: false,
					autoGainControl: false,
					channelCount: { ideal: 2 },
					...(deviceId ? { deviceId: { exact: deviceId } } : {})
				}
			});
		} catch (err) {
			// A newer switch or Stop came while the browser asked: this answer no longer matters.
			if (generation !== this.#generation) return;
			throw err;
		}
		const ctx = this.#ctx;
		if (generation !== this.#generation || !ctx) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}

		this.#teardownStream();
		const track = stream.getAudioTracks()[0];
		track?.addEventListener('ended', this.#onTrackEnded);
		this.#stream = stream;
		this.#source = ctx.createMediaStreamSource(stream);
		if (!this.#analyser) {
			this.#analyser = ctx.createAnalyser();
			this.#analyser.fftSize = FFT;
			this.#analyser.smoothingTimeConstant = 0.2;
		}
		if (!this.scope) {
			this.scope = ctx.createAnalyser();
			this.scope.fftSize = SCOPE_FFT_SIZE;
			this.scope.smoothingTimeConstant = 0;
		}
		if (!this.spectrum) {
			this.spectrum = ctx.createAnalyser();
			this.spectrum.fftSize = SPECTRUM_FFT_SIZE;
			this.spectrum.minDecibels = MIN_DECIBELS;
			this.spectrum.maxDecibels = MAX_DECIBELS;
			this.spectrum.smoothingTimeConstant = 0.6;
		}
		if (!this.#splitter || !this.stereo) {
			const left = ctx.createAnalyser();
			const right = ctx.createAnalyser();
			left.fftSize = right.fftSize = 2048;
			left.smoothingTimeConstant = right.smoothingTimeConstant = 0;
			this.#splitter = ctx.createChannelSplitter(2);
			this.#splitter.connect(left, 0);
			this.#splitter.connect(right, 1);
			this.stereo = { left, right };
		}
		// Analysers and taps only: none of them is connected to ctx.destination. The speakers get the
		// input only through Monitor's own branch (#routeMonitor, below).
		this.#source.connect(this.#analyser);
		this.#source.connect(this.scope);
		this.#source.connect(this.spectrum);
		this.#source.connect(this.#splitter);
		for (const tap of this.#taps) this.#source.connect(tap);
		// Named along with the connection, before any wait, so the store never names another input.
		const settings = track?.getSettings() ?? {};
		this.deviceId = settings.deviceId ?? deviceId ?? '';
		this.deviceLabel = track?.label ?? '';
		this.channelCount = settings.channelCount ?? 0;
		if (ctx.state === 'suspended') {
			try {
				await ctx.resume();
			} catch (err) {
				if (this.#stream === stream) throw err;
			}
			// A newer switch, Stop or an unplug replaced this input while the context resumed (Stop
			// closes the context, which rejects the resume in Chrome): leave things as they made them.
			if (this.#stream !== stream) return;
		}

		this.sampleRate = ctx.sampleRate;
		this.status = 'running';
		this.message = '';
		this.#ensureMeter();
		this.#routeMonitor();
		await this.#refreshDevices();
	}

	/**
	 * Connects Monitor's branch to the input while `monitoring` (made on first use, so with Monitor
	 * off the graph is exactly as without it), and fades it out and disconnects it otherwise.
	 */
	#routeMonitor() {
		const ctx = this.#ctx;
		const input = this.monitoring ? this.#source : null;
		if (ctx && input) (this.#monitorRoute ??= new MonitorRoute(ctx)).play(input);
		else this.#monitorRoute?.play(null);
	}

	#ensureMeter() {
		if (this.#timer || !this.#analyser) return;
		const buffer = new Float32Array(this.#analyser.fftSize);
		this.#timer = setInterval(() => {
			const analyser = this.#analyser;
			if (!analyser) return;
			analyser.getFloatTimeDomainData(buffer);
			let sum = 0;
			for (const sample of buffer) sum += sample * sample;
			const rms = Math.sqrt(sum / buffer.length);
			const now = performance.now();
			this.level = Math.max(0, Math.min(1, rms * 4));
			this.#samples.push({ at: now, rms });
			if (this.#samples.length > 80) this.#samples.shift();

			if (this.#baseline === null && now - this.#armedAt > 280) {
				const armWindow = this.#samples.filter((sample) => sample.at >= this.#armedAt);
				if (armWindow.length >= 3) {
					const sorted = armWindow.map((sample) => sample.rms).sort((a, b) => a - b);
					this.#baseline = sorted[Math.floor(sorted.length / 2)];
				}
			}

			const floor = (this.#baseline ?? 0) + 0.05;
			if (rms >= Math.max(0.06, floor)) {
				if (!this.#above && (this.#onsets.at(-1) ?? 0) < now - 280) this.#onsets.push(now);
				this.#above = true;
			} else if (rms < Math.max(0.04, floor * 0.6)) {
				this.#above = false;
			}
			if (this.#onsets.length > 12) this.#onsets.shift();
			this.tempoBpm = tempoHint(this.#onsets);

			if (
				!this.hot &&
				this.#baseline !== null &&
				sustainedAbove(this.#samples, this.#baseline, this.#sustainMs, now)
			) {
				this.hot = true;
				this.confirmSerial += 1;
			}
		}, 70);
	}

	#teardownStream() {
		this.#source?.disconnect();
		this.#source = null;
		this.#monitorRoute?.play(null);
		if (this.#stream) {
			for (const track of this.#stream.getTracks()) {
				track.removeEventListener('ended', this.#onTrackEnded);
				track.stop();
			}
			this.#stream = null;
		}
	}

	async #listInputs(): Promise<AudioDeviceInfo[]> {
		return inputsOf(await navigator.mediaDevices.enumerateDevices());
	}

	/** Lists the inputs, and checks where the computer plays sound, so Monitor never plays into the SP. */
	async #refreshDevices(): Promise<AudioDeviceInfo[]> {
		const all = await navigator.mediaDevices.enumerateDevices();
		const list = inputsOf(all);
		if (this.status === 'running') {
			this.devices = list;
			const output = defaultOutput(all);
			this.outputKnown = output !== undefined;
			this.outputIsSP = output !== undefined && SP_DEVICE_LABEL.test(output.label);
			this.#routeMonitor();
		}
		return list;
	}

	#onDeviceChange = async () => {
		if (this.status === 'idle') return;
		const ctx = this.#ctx;
		try {
			const list = await this.#refreshDevices();
			if (
				this.status === 'disconnected' &&
				list.some((device) => device.deviceId === this.deviceId)
			) {
				await this.#openStream(this.deviceId);
			}
		} catch (err) {
			if (this.#ctx === ctx) this.#fail(err);
		}
	};

	/**
	 * Only the connected input's track calls this (teardown removes the listener), and it can end
	 * before the status says running: while the context resumes for it.
	 */
	#onTrackEnded = () => {
		if (this.status === 'idle') return;
		this.#teardownStream();
		this.status = 'disconnected';
		this.message = 'The input disconnected. Plug the SP back in, or pick another input.';
	};

	#fail(err: unknown) {
		this.#teardownStream();
		const name = err instanceof Error ? err.name : '';
		if (name === 'NotAllowedError' || name === 'SecurityError') {
			this.status = 'denied';
			this.message =
				'The browser blocked the audio input. Allow the microphone for this site, then press Listen again. Nothing is sent to the speakers.';
		} else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
			this.status = 'no-device';
			this.message = 'No audio input found. Connect the SP with USB, then press Listen again.';
		} else {
			this.status = 'error';
			this.message = `Couldn’t open the input: ${err instanceof Error ? err.message : String(err)}`;
		}
	}
}

export const audioStore = new AudioInputStore();
