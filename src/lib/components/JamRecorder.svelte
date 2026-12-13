<script lang="ts">
	/**
	 * Under the Visualizer on the cheat sheet page: record the SP's USB audio for up to two hours
	 * (long enough for a DJ practice set), see the waveform, play takes back and download them as
	 * 24-bit WAV. Ported from the S-1 cheat sheet's jam recorder, without the synth sound it kept
	 * with each take. It records the input the Visualizer listens to (recorderStore); nothing plays
	 * through the speakers unless Monitor is on, and Monitor doesn't change what's recorded.
	 */
	import { onMount } from 'svelte';
	import { Circle, Download, Pause, Play, Square, Trash2 } from '@lucide/svelte';
	import { audioStore } from '#lib/stores/audio.svelte.js';
	import {
		MAX_SECONDS,
		formatDuration,
		formatSize,
		recorderStore as rec,
		type TakeView
	} from '#lib/stores/recorder.svelte.js';
	import LiveWave from './LiveWave.svelte';
	import TakeWave from './TakeWave.svelte';

	let playingId = $state<string | null>(null);
	let paused = $state(true);
	let progress = $state<Record<string, number>>({});
	let player: HTMLAudioElement | null = null;
	let frame = 0;

	const listening = $derived(audioStore.status === 'running');
	const levelDb = $derived(rec.level > 0 ? 20 * Math.log10(rec.level) : -Infinity);
	const meter = $derived(Math.max(0, Math.min(1, (levelDb + 48) / 48)));
	const hours = MAX_SECONDS / 3600;

	onMount(() => {
		void rec.load();
		return () => {
			cancelAnimationFrame(frame);
			player?.pause();
			player = null;
		};
	});

	function track() {
		cancelAnimationFrame(frame);
		const loop = () => {
			if (!player || !playingId) return;
			const take = rec.takes.find((t) => t.id === playingId);
			if (take && player.duration > 0) {
				progress = { ...progress, [take.id]: player.currentTime / player.duration };
			}
			if (!player.paused) frame = requestAnimationFrame(loop);
		};
		frame = requestAnimationFrame(loop);
	}

	function ensurePlayer(take: TakeView): HTMLAudioElement {
		if (!player) {
			player = new Audio();
			player.preload = 'auto';
			player.addEventListener('ended', () => {
				paused = true;
				if (playingId) progress = { ...progress, [playingId]: 0 };
			});
			player.addEventListener('pause', () => (paused = true));
			player.addEventListener('play', () => {
				paused = false;
				track();
			});
		}
		if (playingId !== take.id) {
			player.pause();
			player.src = take.url;
			playingId = take.id;
		}
		return player;
	}

	async function toggle(take: TakeView) {
		const audio = ensurePlayer(take);
		if (!audio.paused && playingId === take.id) {
			audio.pause();
			return;
		}
		try {
			await audio.play();
		} catch {
			rec.message = 'The browser couldn’t play this take.';
		}
	}

	function seek(take: TakeView, fraction: number) {
		const audio = ensurePlayer(take);
		const apply = () => {
			audio.currentTime = fraction * (audio.duration || take.duration);
			progress = { ...progress, [take.id]: fraction };
		};
		if (audio.readyState >= 1) apply();
		else audio.addEventListener('loadedmetadata', apply, { once: true });
	}

	function fileName(take: TakeView): string {
		const d = new Date(take.createdAt);
		const pad = (n: number) => String(n).padStart(2, '0');
		const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}`;
		const name = take.name
			.replace(/[\\/:*?"<>|·]+/g, '-')
			.replace(/\s+/g, ' ')
			.trim();
		return `${name} ${stamp}.wav`;
	}

	function download(take: TakeView) {
		const a = document.createElement('a');
		a.href = take.url;
		a.download = fileName(take);
		a.click();
	}

	async function remove(take: TakeView) {
		// A take can be a whole set: ask first, since only a downloaded copy would be left.
		if (!confirm(`Delete “${take.name}” (${formatDuration(take.duration)}) from this browser?`)) {
			return;
		}
		if (playingId === take.id) {
			player?.pause();
			playingId = null;
		}
		await rec.remove(take.id);
	}

	const when = (t: number) =>
		new Date(t).toLocaleString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});

	const channels = (n: number) => (n === 1 ? 'mono' : n === 2 ? 'stereo' : `${n} ch`);
</script>

<section class="jam" aria-labelledby="jam-title">
	<h2 id="jam-title" class="jam__title">Jam recorder</h2>
	<p class="jam__text">
		Record the SP’s USB audio for up to {hours} hours, long enough for a DJ practice set, then play it
		back or download a 24-bit WAV. Monitor doesn’t change what’s recorded.
		{#if !listening && !rec.recording}
			Press <strong>Listen to the SP</strong> above first.
		{/if}
	</p>

	{#if listening || rec.recording || rec.busy}
		<div class="deck" class:deck--rec={rec.recording}>
			<button
				type="button"
				class="rec"
				class:rec--on={rec.recording}
				aria-pressed={rec.recording}
				disabled={(!listening && !rec.recording) || rec.busy}
				onclick={() => (rec.recording ? rec.stop() : rec.start())}
			>
				{#if rec.recording}<Square size={18} fill="currentColor" />{:else}<Circle
						size={18}
						fill="currentColor"
					/>{/if}
				<span>{rec.recording ? 'Stop' : rec.busy ? 'Saving…' : 'Record'}</span>
			</button>
			<div class="deck__info">
				<p class="deck__time" aria-live="off">
					<span class="deck__elapsed">{formatDuration(rec.elapsed)}</span>
					<span class="deck__max">of {formatDuration(MAX_SECONDS)}</span>
				</p>
				<div class="meter" aria-hidden="true">
					<span
						class="meter__fill"
						class:meter__fill--hot={levelDb > -12}
						class:meter__fill--clip={levelDb > -1}
						style="inline-size: {meter * 100}%"
					></span>
				</div>
				<p class="deck__meta">
					{#if rec.clipped}
						<span class="clip">
							Clipping: lower the SP’s levels or its USB OUT gain (SHIFT + pad 12, GAIN tab)
						</span>
					{/if}
					{#if listening}
						{audioStore.deviceLabel || 'Audio input'} · {(audioStore.sampleRate / 1000).toFixed(1)}
						kHz{audioStore.channelCount ? ` · ${audioStore.channelCount} ch` : ''}
					{/if}
				</p>
			</div>
		</div>
	{/if}

	{#if rec.recording}
		<LiveWave />
	{/if}

	{#if rec.message}<p class="jam__status" role="status">{rec.message}</p>{/if}

	{#if rec.takes.length}
		<ul class="takes">
			{#each rec.takes as take (take.id)}
				<li class="take" class:take--playing={playingId === take.id && !paused}>
					<div class="take__head">
						<div>
							<p class="take__name">{take.name}</p>
							<p class="take__meta">
								{when(take.createdAt)} · {formatDuration(take.duration)} ·
								{(take.sampleRate / 1000).toFixed(1)}&nbsp;kHz {channels(take.channelCount)} ·
								{formatSize(take.wav.size)}
							</p>
						</div>
						<button
							type="button"
							class="jam__btn jam__btn--danger"
							aria-label="Delete {take.name}"
							title="Delete {take.name}"
							onclick={() => remove(take)}
						>
							<Trash2 size={13} />
						</button>
					</div>
					<TakeWave
						peaks={take.peaks}
						duration={take.duration}
						progress={progress[take.id] ?? 0}
						label="Playback position of {take.name}"
						onseek={(f) => seek(take, f)}
					/>
					<div class="take__actions">
						<button type="button" class="jam__btn jam__btn--accent" onclick={() => toggle(take)}>
							{#if playingId === take.id && !paused}<Pause size={14} /> Pause{:else}<Play
									size={14}
								/>
								Play{/if}
						</button>
						<button type="button" class="jam__btn" onclick={() => download(take)}>
							<Download size={14} /> Download WAV
						</button>
					</div>
				</li>
			{/each}
		</ul>
	{:else if rec.loaded && listening}
		<p class="jam__hint">No takes yet. Press Record and play the SP.</p>
	{/if}

	{#if rec.takes.length || listening}
		<p class="jam__hint">
			{rec.persistent
				? 'Takes stay in this browser until you delete them. Download the WAV to keep a copy.'
				: 'This browser won’t store takes, so download each one before closing the tab.'}
			Recording stops at {hours} hours, or when you stop listening.
		</p>
	{/if}
</section>

<style>
	.jam {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-top: 0.65rem;
		padding: 0.7rem 0.8rem;
		background: #10141b;
		border: 1px solid #262c38;
		border-radius: 0.65rem;
	}

	.jam__title {
		margin: 0;
		font-size: 0.72rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #94a3b8;
	}

	.jam__text,
	.jam__status,
	.jam__hint {
		margin: 0;
		font-size: 0.74rem;
		line-height: 1.4;
		color: #94a3b8;
	}

	.jam__text strong {
		color: #e2e8f0;
	}

	.jam__status {
		color: #e2e8f0;
	}

	.jam__hint {
		font-size: 0.7rem;
		color: #64748b;
	}

	.jam__btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		margin: 0;
		padding: 0.3rem 0.65rem;
		border-radius: 999px;
		border: 1px solid #334155;
		background: #171b22;
		color: #e2e8f0;
		font-size: 0.74rem;
		font-weight: 800;
		cursor: pointer;
		width: auto;
	}

	.jam__btn:hover {
		border-color: #fb923c;
		color: #fff;
	}

	.jam__btn--accent {
		border-color: rgba(249, 115, 22, 0.6);
		background: rgba(249, 115, 22, 0.14);
		color: #ffedd5;
	}

	.jam__btn--danger {
		padding: 0.3rem 0.45rem;
		color: #fca5a5;
	}

	.jam__btn--danger:hover {
		border-color: #ef4444;
		color: #fecaca;
	}

	.deck {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		padding: 0.8rem;
		background: #0b0d11;
		border: 1px solid #2a2f3a;
		border-radius: 0.75rem;
		transition: border-color 0.2s ease;
	}

	.deck--rec {
		border-color: #b91c1c;
		box-shadow: 0 0 18px rgba(239, 68, 68, 0.18);
	}

	.rec {
		display: grid;
		place-items: center;
		gap: 0.1rem;
		flex: none;
		inline-size: 4.6rem;
		block-size: 4.6rem;
		margin: 0;
		padding: 0;
		font-size: 0.72rem;
		font-weight: 800;
		color: #fecaca;
		background: radial-gradient(circle at 50% 40%, #3f1d22, #1c0d10);
		border: 2px solid #b91c1c;
		border-radius: 999px;
		cursor: pointer;
	}

	.rec:hover:not(:disabled) {
		border-color: #ef4444;
	}

	.rec :global(svg) {
		color: #ef4444;
	}

	.rec--on {
		color: #fff1f2;
		background: radial-gradient(circle at 50% 40%, #7f1d1d, #3f1d22);
		animation: rec-pulse 1.4s ease-in-out infinite;
	}

	.rec--on :global(svg) {
		color: #fff1f2;
	}

	.rec:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	@keyframes rec-pulse {
		50% {
			box-shadow: 0 0 0 8px rgba(239, 68, 68, 0.18);
		}
	}

	.deck__info {
		display: grid;
		flex: 1 1 auto;
		gap: 0.35rem;
		min-inline-size: 0;
	}

	.deck__time {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.45rem;
		margin: 0;
	}

	.deck__elapsed {
		font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
		font-size: 1.5rem;
		font-weight: 800;
		color: #f8fafc;
	}

	.deck--rec .deck__elapsed {
		color: #fecaca;
	}

	.deck__max {
		font-size: 0.72rem;
		color: #64748b;
	}

	.meter {
		block-size: 8px;
		overflow: hidden;
		background: #1e2430;
		border-radius: 999px;
	}

	.meter__fill {
		display: block;
		block-size: 100%;
		background: linear-gradient(90deg, #15803d, #4ade80);
		border-radius: inherit;
		transition: inline-size 0.06s linear;
	}

	.meter__fill--hot {
		background: linear-gradient(90deg, #15803d, #4ade80 70%, #facc15);
	}

	.meter__fill--clip {
		background: linear-gradient(90deg, #15803d, #facc15 70%, #ef4444);
	}

	.deck__meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0;
		font-size: 0.7rem;
		color: #64748b;
		overflow-wrap: anywhere;
	}

	.clip {
		font-weight: 800;
		color: #fca5a5;
	}

	.takes {
		display: grid;
		gap: 0.6rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.take {
		display: grid;
		gap: 0.5rem;
		padding: 0.7rem;
		background: #0b0d11;
		border: 1px solid #2a2f3a;
		border-radius: 0.7rem;
	}

	.take--playing {
		border-color: #ea580c;
	}

	.take__head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.6rem;
	}

	.take__name {
		margin: 0;
		font-size: 0.86rem;
		font-weight: 800;
		color: #f1f5f9;
	}

	.take__meta {
		margin: 0.15rem 0 0;
		font-size: 0.7rem;
		color: #64748b;
	}

	.take__actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	@media (pointer: coarse) {
		.jam__btn {
			min-block-size: 2.25rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.rec--on {
			animation: none;
		}

		.meter__fill {
			transition: none;
		}
	}
</style>
