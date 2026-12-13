<script lang="ts">
	/**
	 * Under the live mirror on the cheat sheet page: the SP's USB audio as an oscilloscope
	 * (trigger-locked, cycle zoom, pitch readout), a log-frequency spectrum, a scrolling spectrogram
	 * and a stereo view (goniometer, correlation, balance, width), ported from the S-1 cheat sheet.
	 * Audio comes from `audioStore`, the same opt-in input the lessons listen to. It reaches the
	 * speakers only through Monitor, next to the input picker: off whenever listening starts, and
	 * silent when it could feed back (see the store). The animation loop runs only while the input
	 * is open.
	 */
	import { AudioWaveform, HeadphoneOff, Headphones, X } from '@lucide/svelte';
	import { audioStore, MAX_DECIBELS, MIN_DECIBELS } from '#lib/stores/audio.svelte.js';
	import {
		formatCents,
		formatHz,
		noteName,
		PitchDetector,
		type Pitch
	} from '#lib/visualizer/dsp.js';
	import { MINUS } from '#lib/visualizer/draw.js';
	import {
		createSpectrogramState,
		createSpectrumState,
		createStereoState,
		drawScope,
		drawSpectrogram,
		drawSpectrum,
		drawStereo,
		type SpectrogramState,
		type SpectrumState,
		type StereoFrame,
		type Surface
	} from '#lib/visualizer/render.js';
	import { autoGainTarget, scopeWindow, SignalWatch, tooQuiet } from '#lib/visualizer/scope.js';

	type View = 'scope' | 'spectrum' | 'spectrogram' | 'stereo';
	const VIEWS: { id: View; label: string; title: string }[] = [
		{ id: 'scope', label: 'Scope', title: 'Oscilloscope: the waveform' },
		{ id: 'spectrum', label: 'Spectrum', title: 'Spectrum: level by frequency' },
		{ id: 'spectrogram', label: 'Spectrogram', title: 'Spectrogram: the spectrum over time' },
		{ id: 'stereo', label: 'Stereo', title: 'Stereo: width, balance and phase' }
	];
	const CYCLE_OPTIONS = [1, 2, 4, 8];
	/** Nothing has reached a readable level for this long: suggest more gain. */
	const QUIET_HINT_AFTER_MS = 3000;

	let view = $state<View>('scope');
	let cycles = $state(2);
	let canvas = $state<HTMLCanvasElement | null>(null);

	// Readouts, refreshed ~10× per second from the animation loop.
	let note = $state('');
	let frequency = $state('');
	let cents = $state('');
	let triggerText = $state('');
	let locked = $state(false);
	let gainText = $state('');
	let levelText = $state('');
	let silent = $state(false);
	let quiet = $state(false);

	const open = $derived(audioStore.status !== 'idle');
	const listening = $derived(audioStore.status === 'running' || audioStore.status === 'requesting');
	const running = $derived(audioStore.status === 'running');
	const retryable = $derived(
		audioStore.status === 'denied' ||
			audioStore.status === 'no-device' ||
			audioStore.status === 'error'
	);
	/** Monitor is on but silent: the input isn't the SP, or the computer plays through the SP. */
	const monitorHeld = $derived(running && audioStore.monitor && !audioStore.monitoring);
	const monitorNote = $derived.by(() => {
		if (!running || !audioStore.monitor) return '';
		if (!audioStore.spSelected) {
			return `Monitor only plays an input named SP-404, so “${audioStore.deviceLabel || 'this input'}” stays silent: a microphone would feed back into your speakers.`;
		}
		if (audioStore.outputIsSP) {
			return 'This computer’s sound goes out through the SP, so Monitor stays silent: with EXT SOURCE lit, the SP would send it back out over USB and it would feed back. Choose other speakers or headphones as the computer’s sound output.';
		}
		if (!audioStore.outputKnown) {
			return 'This browser doesn’t say which speakers it plays through. If they’re the SP itself (SP-404MKII-OUT), turn Monitor off: it can feed back.';
		}
		return '';
	});
	const viewTitle = $derived(VIEWS.find((v) => v.id === view)?.title ?? '');
	const canvasLabel = $derived(
		`${viewTitle}, from the audio input${note && view !== 'stereo' ? `, pitch ${note} ${frequency}` : ''}`
	);

	$effect(() => {
		const el = canvas;
		if (!el) return;
		const ctx = el.getContext('2d', { alpha: false });
		if (!ctx) return;

		const surface: Surface = { ctx, width: 0, height: 0, dpr: 1 };
		let spectrumState: SpectrumState | null = null;
		let spectrogramState: SpectrogramState | null = null;
		const stereoState = createStereoState();
		const resize = () => {
			const rect = el.getBoundingClientRect();
			const dpr = Math.min(window.devicePixelRatio || 1, 3);
			const width = Math.max(1, Math.round(rect.width * dpr));
			const height = Math.max(1, Math.round(rect.height * dpr));
			if (width === surface.width && height === surface.height && dpr === surface.dpr) return;
			el.width = width;
			el.height = height;
			surface.width = width;
			surface.height = height;
			surface.dpr = dpr;
			spectrumState = null;
			spectrogramState = null;
		};
		resize();
		const observer = new ResizeObserver(resize);
		observer.observe(el);

		const detector = new PitchDetector(8192);
		const watch = new SignalWatch(performance.now());
		const idle = new Float32Array(8);
		let timeData: Float32Array<ArrayBuffer> | null = null;
		let freqData: Float32Array<ArrayBuffer> | null = null;
		let left: Float32Array<ArrayBuffer> | null = null;
		let right: Float32Array<ArrayBuffer> | null = null;
		let pitch: Pitch | null = null;
		let frameNo = 0;
		let gain = 1;
		let loudAt = performance.now();
		let lastReadout = 0;
		let raf = 0;

		const frame = (now: number) => {
			raf = requestAnimationFrame(frame);
			const scope = audioStore.scope;
			const spectrum = audioStore.spectrum;
			if (audioStore.status !== 'running' || !scope || !spectrum) {
				drawScope(surface, { samples: idle, start: 0, span: 4, gain: 1, cycles: 0 });
				watch.hear(now, 0, true);
				loudAt = now;
				return;
			}
			const sampleRate = scope.context.sampleRate;
			if (timeData?.length !== scope.fftSize) timeData = new Float32Array(scope.fftSize);
			scope.getFloatTimeDomainData(timeData);
			if (view !== 'stereo' && frameNo++ % 2 === 0) pitch = detector.detect(timeData, sampleRate);
			if (view === 'stereo') pitch = null;

			let peak = 0;
			for (let i = timeData.length - 4096; i < timeData.length; i++) {
				const v = Math.abs(timeData[i]);
				if (v > peak) peak = v;
			}
			watch.hear(now, peak, pitch !== null);
			if (!tooQuiet(peak)) loudAt = now;

			let shown = { start: 0, span: 0, cycles: 0, locked: false };
			if (view === 'scope') {
				shown = scopeWindow(timeData, sampleRate, pitch?.period ?? null, cycles);
				let segmentPeak = 0;
				const end = Math.min(timeData.length, Math.ceil(shown.start + shown.span) + 1);
				for (let i = Math.max(0, Math.floor(shown.start)); i < end; i++) {
					const v = Math.abs(timeData[i]);
					if (v > segmentPeak) segmentPeak = v;
				}
				gain += (autoGainTarget(segmentPeak, gain) - gain) * 0.12;
				drawScope(surface, {
					samples: timeData,
					start: shown.start,
					span: shown.span,
					gain,
					cycles: shown.cycles
				});
			} else if (view === 'stereo') {
				const nodes = audioStore.stereo;
				let stereo: StereoFrame | null = null;
				if (nodes && audioStore.channelCount !== 1) {
					if (left?.length !== nodes.left.fftSize) {
						left = new Float32Array(nodes.left.fftSize);
						right = new Float32Array(nodes.right.fftSize);
					}
					nodes.left.getFloatTimeDomainData(left);
					nodes.right.getFloatTimeDomainData(right!);
					stereo = { l: left, r: right! };
				}
				drawStereo(
					surface,
					stereo,
					audioStore.channelCount === 1 ? 'Mono input: no stereo' : 'No stereo data',
					stereoState
				);
			} else {
				spectrum.smoothingTimeConstant = view === 'spectrum' ? 0.6 : 0.25;
				if (freqData?.length !== spectrum.frequencyBinCount) {
					freqData = new Float32Array(spectrum.frequencyBinCount);
				}
				spectrum.getFloatFrequencyData(freqData);
				const spectrumFrame = {
					db: freqData,
					binHz: sampleRate / spectrum.fftSize,
					minDb: MIN_DECIBELS,
					maxDb: MAX_DECIBELS,
					maxHz: sampleRate / 2,
					pitch: pitch?.frequency ?? null
				};
				if (view === 'spectrum') {
					spectrumState ??= createSpectrumState(surface.width, MIN_DECIBELS);
					drawSpectrum(surface, spectrumFrame, spectrumState);
				} else {
					spectrogramState ??= createSpectrogramState(
						surface.width,
						surface.height,
						Math.max(1, Math.round(surface.dpr))
					);
					if (spectrogramState) drawSpectrogram(surface, spectrumFrame, spectrogramState);
				}
			}

			if (now - lastReadout > 100) {
				lastReadout = now;
				if (pitch) {
					const n = noteName(pitch.frequency);
					note = n.name;
					frequency = formatHz(pitch.frequency);
					cents = formatCents(n.cents);
				} else {
					note = '';
					frequency = '';
					cents = '';
				}
				if (view === 'scope') {
					const ms = (shown.span / sampleRate) * 1000;
					locked = shown.locked;
					triggerText = shown.locked
						? `Locked · ${shown.cycles} ${shown.cycles === 1 ? 'cycle' : 'cycles'} · ${ms.toFixed(1)} ms`
						: `Free-run · ${ms.toFixed(0)} ms`;
					gainText = gain > 1.05 ? `×${gain.toFixed(1)}` : '';
				}
				levelText =
					peak > 0
						? `${Math.max(-99, 20 * Math.log10(peak))
								.toFixed(0)
								.replace('-', MINUS)} dBFS peak`
						: `${MINUS}∞ dBFS`;
				silent = watch.silent(now);
				quiet = !silent && now - loudAt > QUIET_HINT_AFTER_MS;
			}
		};
		raf = requestAnimationFrame(frame);

		return () => {
			cancelAnimationFrame(raf);
			observer.disconnect();
		};
	});
</script>

<section class="viz" aria-labelledby="viz-title">
	<div class="viz__head">
		<h2 id="viz-title" class="viz__title">Audio from the SP</h2>
		{#if open}
			<button
				type="button"
				class="viz__btn viz__btn--on"
				title="Stops the audio input, here and in the lessons"
				onclick={() => audioStore.stop()}
			>
				<X size={14} />
				{listening ? 'Stop listening' : 'Close'}
			</button>
		{:else}
			<button type="button" class="viz__btn" onclick={() => audioStore.start()}>
				<AudioWaveform size={14} />
				Listen to the SP
			</button>
		{/if}
	</div>

	{#if !open}
		<p class="viz__text">
			Optional. See the SP’s USB audio as a waveform, spectrum, spectrogram or stereo image. The
			browser asks to use the input; nothing plays through your speakers unless you turn on Monitor.
		</p>
	{:else}
		<div class="viz__bar">
			<div class="viz__views" role="group" aria-label="Visualizer view">
				{#each VIEWS as v (v.id)}
					<button
						type="button"
						class="viz__view"
						class:viz__view--active={view === v.id}
						aria-pressed={view === v.id}
						title={v.title}
						onclick={() => (view = v.id)}
					>
						{v.label}
					</button>
				{/each}
			</div>
			{#if running}
				<div class="viz__source">
					{#if audioStore.devices.length > 1}
						<label class="viz__field">
							<span>Input</span>
							<select
								value={audioStore.deviceId}
								onchange={(event) => audioStore.selectDevice(event.currentTarget.value)}
							>
								{#if !audioStore.devices.some((device) => device.deviceId === audioStore.deviceId)}
									<!-- The browser's default input has an id of its own ("default"), not in the list. -->
									<option value={audioStore.deviceId}
										>{audioStore.deviceLabel || 'Default input'}</option
									>
								{/if}
								{#each audioStore.devices as device (device.deviceId)}
									<option value={device.deviceId}>{device.label}</option>
								{/each}
							</select>
						</label>
					{/if}
					<button
						type="button"
						class="viz__chip viz__monitor"
						class:viz__monitor--on={audioStore.monitoring}
						class:viz__monitor--held={monitorHeld}
						aria-pressed={audioStore.monitor}
						onclick={() => audioStore.setMonitor(!audioStore.monitor)}
						title={audioStore.monitor
							? 'Monitor is on: the SP plays through this computer. Turn it off when you listen on the SP’s PHONES or LINE OUT.'
							: 'Hear the SP through this computer’s speakers or headphones (Bluetooth ones add a delay you can hear). Leave it off when you listen on the SP’s PHONES or LINE OUT, or you’ll hear it twice, a little late.'}
					>
						{#if audioStore.monitor}
							<Headphones size={13} />
						{:else}
							<HeadphoneOff size={13} />
						{/if}
						Monitor
					</button>
				</div>
			{/if}
		</div>
		{#if monitorNote}
			<p class="viz__monitor-note" role="status">{monitorNote}</p>
		{/if}

		<div class="viz__stage">
			<div class="viz__screen" role="img" aria-label={canvasLabel}>
				<canvas bind:this={canvas} class="viz__canvas" aria-hidden="true"></canvas>
			</div>

			{#if running}
				{#if view !== 'stereo'}
					<div class="viz__readout viz__readout--pitch" aria-live="off">
						{#if note}
							<span class="viz__note">{note}</span>
							<span class="viz__hz">{frequency}</span>
							<span class="viz__cents">{cents}</span>
						{:else}
							<span class="viz__hz viz__muted">No stable pitch</span>
						{/if}
					</div>
				{/if}
				{#if view === 'scope'}
					<div class="viz__readout viz__readout--trigger">
						<span class:viz__locked={locked}>{triggerText}</span>
						{#if gainText}<span class="viz__muted" title="Auto vertical gain">{gainText}</span>{/if}
					</div>
				{/if}
				{#if silent}
					<p class="viz__overlay viz__overlay--soft">
						No signal. Play a pad or a pattern on the SP. If it’s playing, check that the input is
						the SP.
					</p>
				{/if}
			{:else}
				<div class="viz__overlay" role="status">
					<p>{audioStore.message || 'Starting the audio input…'}</p>
					{#if retryable}
						<button type="button" class="viz__retry" onclick={() => audioStore.start()}>
							Try again
						</button>
					{/if}
				</div>
			{/if}
		</div>

		<div class="viz__footer">
			{#if view === 'scope'}
				<div class="viz__cycles" role="group" aria-label="Cycles shown">
					<span>Cycles</span>
					{#each CYCLE_OPTIONS as n (n)}
						<button
							type="button"
							class="viz__chip"
							class:viz__chip--active={cycles === n}
							aria-pressed={cycles === n}
							onclick={() => (cycles = n)}
						>
							{n}
						</button>
					{/each}
				</div>
				<span class="viz__hint">Locks to a pitched sound; drums and noise free-run.</span>
			{:else if view === 'spectrum'}
				<span class="viz__hint"
					>Green markers: a pitched sound’s fundamental (f₀) and harmonics.</span
				>
			{:else if view === 'spectrogram'}
				<span class="viz__hint">Newest on the right; brighter = louder (−100 to −10 dBFS).</span>
			{:else}
				<span class="viz__hint">
					Upright line = mono, a round cloud = wide, flat = out of phase (it cancels in mono).
				</span>
			{/if}
			{#if running && !audioStore.spSelected}
				<span class="viz__warn">
					No input named “SP-404” found; showing “{audioStore.deviceLabel || 'default input'}”.
					{audioStore.devices.length > 1 ? 'Pick the SP under Input.' : 'Connect the SP with USB.'}
				</span>
			{:else if running}
				{#if quiet}
					<span class="viz__warn">
						Quiet input. The SP’s USB OUT gain is under SHIFT + pad 12 (GAIN tab).
					</span>
				{/if}
				<span class="viz__muted viz__meta">
					{audioStore.deviceLabel} · {(audioStore.sampleRate / 1000).toFixed(1)} kHz{audioStore.channelCount
						? ` · ${audioStore.channelCount} ch`
						: ''}{levelText ? ` · ${levelText}` : ''}
				</span>
			{/if}
		</div>
	{/if}
</section>

<style>
	.viz {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-top: 0.65rem;
		padding: 0.7rem 0.8rem;
		background: #10141b;
		border: 1px solid #262c38;
		border-radius: 0.65rem;
	}

	.viz__head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem;
	}

	.viz__title {
		margin: 0;
		font-size: 0.72rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #94a3b8;
	}

	.viz__btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0;
		padding: 0.35rem 0.7rem;
		border-radius: 999px;
		border: 1px solid #334155;
		background: #171b22;
		color: #e2e8f0;
		font-size: 0.76rem;
		font-weight: 800;
		cursor: pointer;
		width: auto;
	}

	.viz__btn:hover {
		border-color: #4ade80;
		color: #fff;
	}

	.viz__btn--on {
		border-color: rgba(74, 222, 128, 0.6);
		background: rgba(74, 222, 128, 0.14);
		color: #dcfce7;
	}

	.viz__text {
		margin: 0;
		font-size: 0.74rem;
		line-height: 1.4;
		color: #94a3b8;
	}

	.viz__bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem 0.6rem;
	}

	.viz__views {
		display: grid;
		grid-template-columns: repeat(4, auto);
		flex: 1 1 auto;
		padding: 0.15rem;
		background: #0b0d12;
		border: 1px solid #222a35;
		border-radius: 999px;
	}

	.viz__view {
		padding: 0.24rem 0.45rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: #94a3b8;
		background: transparent;
		border: none;
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
		width: auto;
		white-space: nowrap;
	}

	.viz__view:hover {
		color: #e2e8f0;
	}

	.viz__view--active {
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.16);
		box-shadow: inset 0 0 0 1px rgba(74, 222, 128, 0.45);
	}

	.viz__source {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.6rem;
		min-inline-size: 0;
	}

	.viz__monitor {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}

	.viz__monitor-note {
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.4;
		color: #fcd34d;
	}

	.viz__field {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.68rem;
		font-weight: 700;
		color: #94a3b8;
		min-inline-size: 0;
		max-inline-size: 100%;
	}

	.viz__field select {
		min-inline-size: 0;
		max-inline-size: 14rem;
		padding: 0.2rem 0.35rem;
		font-size: 0.7rem;
		color: #e2e8f0;
		background: #0b0d12;
		border: 1px solid #334155;
		border-radius: 0.35rem;
	}

	.viz__stage {
		container-type: inline-size;
		container-name: viz-stage;
		position: relative;
		border-radius: 0.5rem;
		overflow: hidden;
		box-shadow:
			inset 0 0 0 1px #1a2230,
			0 0 0 1px rgba(0, 0, 0, 0.4);
	}

	.viz__canvas {
		display: block;
		inline-size: 100%;
		block-size: clamp(160px, 22vw, 240px);
		background: #06080b;
	}

	.viz__readout {
		position: absolute;
		display: flex;
		align-items: baseline;
		gap: 0.45rem;
		padding: 0.2rem 0.45rem;
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		font-size: 0.7rem;
		color: #cbd5e1;
		background: rgba(6, 8, 11, 0.62);
		border-radius: 0.35rem;
		pointer-events: none;
		backdrop-filter: blur(2px);
	}

	.viz__readout--pitch {
		top: 0.4rem;
		left: 0.4rem;
	}

	.viz__readout--trigger {
		top: 0.4rem;
		right: 0.4rem;
	}

	/* Narrow screens: keep the pitch readout alone at the top. */
	@container viz-stage (max-width: 540px) {
		.viz__readout--trigger {
			top: auto;
			bottom: 0.4rem;
			right: auto;
			left: 0.4rem;
		}
	}

	.viz__note {
		font-size: 1.05rem;
		font-weight: 800;
		color: #bbf7d0;
		text-shadow: 0 0 10px rgba(74, 222, 128, 0.55);
	}

	.viz__hz {
		font-weight: 700;
		color: #e2e8f0;
	}

	.viz__cents {
		color: #94a3b8;
	}

	.viz__locked {
		color: #86efac;
	}

	.viz__muted {
		color: #64748b;
	}

	.viz__overlay {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		margin: 0;
		padding: 1rem 1.5rem;
		font-size: 0.78rem;
		line-height: 1.5;
		text-align: center;
		color: #fcd34d;
		background: rgba(6, 8, 11, 0.78);
	}

	.viz__overlay p {
		margin: 0;
		max-inline-size: 46ch;
	}

	.viz__overlay--soft {
		inset: auto 0.5rem 2.1rem 0.5rem;
		padding: 0.4rem 0.75rem;
		font-size: 0.72rem;
		color: #e2e8f0;
		background: rgba(6, 8, 11, 0.72);
		border-radius: 0.4rem;
	}

	.viz__retry {
		padding: 0.3rem 0.8rem;
		font-size: 0.72rem;
		font-weight: 700;
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.14);
		border: 1px solid rgba(74, 222, 128, 0.5);
		border-radius: 999px;
		cursor: pointer;
		margin: 0;
		width: auto;
	}

	.viz__footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.8rem;
		font-size: 0.7rem;
		color: #94a3b8;
	}

	.viz__cycles {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-weight: 700;
	}

	.viz__cycles > span {
		margin-inline-end: 0.15rem;
	}

	.viz__chip {
		min-inline-size: 1.7rem;
		padding: 0.15rem 0.45rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: #94a3b8;
		background: #171b22;
		border: 1px solid #2e3543;
		border-radius: 0.35rem;
		cursor: pointer;
		margin: 0;
		width: auto;
	}

	.viz__chip--active {
		color: #dcfce7;
		background: rgba(74, 222, 128, 0.16);
		border-color: rgba(74, 222, 128, 0.55);
	}

	/* Monitor playing: lit like the trace, since the SP is coming out of the speakers. */
	.viz__monitor--on,
	.viz__monitor--on:hover {
		color: #052e16;
		background: #4ade80;
		border-color: #4ade80;
	}

	/* Monitor on but silent: the note under the bar says why. */
	.viz__monitor--held {
		color: #fcd34d;
		border-color: rgba(251, 191, 36, 0.6);
	}

	.viz__hint {
		color: #64748b;
	}

	.viz__warn {
		color: #fcd34d;
	}

	.viz__meta {
		margin-inline-start: auto;
	}

	@media (pointer: coarse) {
		.viz__view,
		.viz__chip,
		.viz__btn,
		.viz__field select {
			min-block-size: 2.25rem;
		}
	}
</style>
