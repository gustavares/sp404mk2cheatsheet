<script lang="ts">
	/**
	 * Under the drawing on the cheat sheet page: connect the SP-404 over MIDI, and the pads you
	 * play light up on the drawing while DJ mode, the effect knobs and the looper show the values
	 * the SP reports (sense/mirror.ts). Listen only: nothing is sent to the SP.
	 */
	import { midiStore } from '#lib/stores/midi.svelte.js';
	import {
		DJ_HOLDS,
		mirrorHeard,
		type Deck,
		type DjHold,
		type FxBus,
		type LooperAction
	} from '#lib/sense/mirror.js';
	import { Cable, Unplug } from '@lucide/svelte';

	const DECK_NAMES: Record<Deck, string> = { 1: 'CH1', 2: 'CH2', 3: 'Pattern' };
	const HOLD_NAMES: Record<DjHold, string> = {
		return: 'Return',
		'bend+': 'Bend +',
		'bend-': 'Bend −',
		'bpm+': 'BPM +',
		'bpm-': 'BPM −'
	};
	const BUS_NAMES: Record<FxBus, string> = {
		1: 'BUS 1',
		2: 'BUS 2',
		3: 'BUS 3',
		4: 'BUS 4',
		5: 'INPUT'
	};
	const LOOPER_NAMES: Record<LooperAction, string> = {
		exit: 'EXIT',
		'tempo-reset': 'tempo reset (PITCH/SPEED)',
		delete: 'delete (DEL)',
		overdub: 'overdub (RESAMPLE)',
		undo: 'UNDO',
		redo: 'REDO'
	};
	const CTRLS = [1, 2, 3, 4, 5, 6];

	const connected = $derived(midiStore.status === 'connected');
	const mirror = $derived(midiStore.mirror);
	const heard = $derived(mirrorHeard(midiStore.mirror));
	const percent = (value: number) => `${(value / 127) * 100}%`;
</script>

<section class="mirror" aria-labelledby="mirror-title">
	<div class="mirror__head">
		<h2 id="mirror-title" class="mirror__title">Live from the SP</h2>
		{#if connected}
			<button
				type="button"
				class="mirror__btn mirror__btn--on"
				onclick={() => midiStore.disconnect()}
			>
				<Unplug size={14} />
				MIDI connected
			</button>
		{:else}
			<button
				type="button"
				class="mirror__btn"
				disabled={midiStore.status === 'requesting'}
				onclick={() => midiStore.connect()}
			>
				<Cable size={14} />
				{midiStore.status === 'requesting' ? 'Waiting…' : 'Connect SP-404'}
			</button>
		{/if}
	</div>

	{#if !connected}
		<p class="mirror__text">
			Optional. Connect the SP over USB and the pads you play light up on the drawing, with DJ mode,
			effect knob and looper values here. Chrome or Edge. Nothing is sent to the SP.
		</p>
	{:else}
		<label class="mirror__pick">
			<span class="visually-hidden">MIDI input</span>
			<select
				value={midiStore.inputId}
				onchange={(event) => midiStore.selectInput(event.currentTarget.value)}
			>
				<option value="">Choose the SP-404 port</option>
				{#each midiStore.inputs as port (port.id)}
					<option value={port.id}>{port.name}{port.connected ? '' : ' (unplugged)'}</option>
				{/each}
			</select>
		</label>
		<p class="mirror__text">
			{#if !midiStore.inputReady}
				No SP-404 port picked itself. Choose it above if you see it in the list.
			{:else if midiStore.lastHit}
				Last: {midiStore.lastHit.label}.
			{:else}
				Hearing {midiStore.portName}. Play a pad or turn a knob. If a pad stays dark, PAD Note Out
				may be off (SHIFT + pad 13, then SYSTEM).
			{/if}
		</p>

		{#if heard.dj}
			<div class="group" role="group" aria-labelledby="mirror-dj">
				<h3 id="mirror-dj" class="group__title">DJ mode</h3>
				{#each heard.decks as id (id)}
					{@const deck = mirror.decks[id]}
					<div class="deck">
						<div class="deck__row">
							<span class="deck__name">{DECK_NAMES[id]}</span>
							<span class="bar" aria-hidden="true">
								<span class="bar__fill" style:width={percent(deck.level ?? 0)}></span>
							</span>
							<span class="num">
								<span class="visually-hidden">Level</span>
								{deck.level ?? '–'}
							</span>
							{#if deck.playing !== null}
								<span class="state" class:state--on={deck.playing}>
									{deck.playing ? '▶ Playing' : '❚❚ Paused'}
								</span>
							{/if}
						</div>
						<div class="deck__chips">
							<span class="chip" class:chip--on={deck.sync}>
								SYNC<span class="visually-hidden">{deck.sync ? ' on' : ' off'}</span>
							</span>
							<span class="chip" class:chip--on={deck.cue}>
								CUE<span class="visually-hidden">{deck.cue ? ' on' : ' off'}</span>
							</span>
							{#each DJ_HOLDS as hold (hold)}
								<span class="chip chip--hold" class:chip--on={deck.held[hold]}>
									{HOLD_NAMES[hold]}<span class="visually-hidden"
										>{deck.held[hold] ? ' held' : ''}</span
									>
								</span>
							{/each}
						</div>
					</div>
				{/each}
				{#if mirror.xfade !== null}
					<div class="xfade">
						<span class="deck__name">X-FADE</span>
						<span class="xfade__end" aria-hidden="true">CH1</span>
						<span class="xfade__track" aria-hidden="true">
							<span class="xfade__thumb" style:left={percent(mirror.xfade)}></span>
						</span>
						<span class="xfade__end" aria-hidden="true">CH2</span>
						<span class="num">
							<span class="visually-hidden">CH1 to CH2</span>
							{127 - mirror.xfade}:{mirror.xfade}
						</span>
					</div>
				{/if}
			</div>
		{/if}

		{#if heard.fx.length > 0}
			<div class="group" role="group" aria-labelledby="mirror-fx">
				<h3 id="mirror-fx" class="group__title">Effect knobs, Ctrl 1–6</h3>
				<table class="fx">
					<thead>
						<tr>
							<th scope="col">Bus</th>
							{#each CTRLS as ctrl (ctrl)}
								<th scope="col">{ctrl}</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each heard.fx as bus (bus)}
							<tr>
								<th scope="row">{BUS_NAMES[bus]}</th>
								{#each mirror.fx[bus] as value, index (index)}
									<td>{value ?? '–'}</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}

		{#if heard.looper}
			<div class="group" role="group" aria-labelledby="mirror-looper">
				<h3 id="mirror-looper" class="group__title">Looper</h3>
				<div class="deck__chips">
					{#if mirror.looper.sampling !== null}
						<span class="chip" class:chip--on={mirror.looper.sampling}>
							{mirror.looper.sampling ? 'Sampling' : 'Stopped'}
						</span>
					{/if}
					{#if mirror.looper.ctrl3 !== null}
						<span class="chip">CTRL 3 (BPM / PLAY-RATE) {mirror.looper.ctrl3}</span>
					{/if}
					{#if mirror.looper.last}
						<span class="chip">Last: {LOOPER_NAMES[mirror.looper.last]}</span>
					{/if}
				</div>
			</div>
		{/if}
	{/if}

	{#if midiStore.message}
		<p class="mirror__text mirror__text--warn">{midiStore.message}</p>
	{/if}
	{#if midiStore.note}
		<p class="mirror__text">{midiStore.note}</p>
	{/if}
</section>

<style>
	.mirror {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-top: 0.65rem;
		padding: 0.7rem 0.8rem;
		background: #10141b;
		border: 1px solid #262c38;
		border-radius: 0.65rem;
	}

	.mirror__head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem;
	}

	.mirror__title {
		margin: 0;
		font-size: 0.72rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #94a3b8;
	}

	.mirror__btn {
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

	.mirror__btn:hover:not(:disabled) {
		border-color: #ea580c;
		color: #fff;
	}

	.mirror__btn:disabled {
		opacity: 0.6;
		cursor: wait;
	}

	.mirror__btn--on {
		border-color: rgba(234, 88, 12, 0.7);
		background: rgba(234, 88, 12, 0.16);
		color: #ffedd5;
	}

	.mirror__text {
		margin: 0;
		font-size: 0.74rem;
		line-height: 1.4;
		color: #94a3b8;
	}

	.mirror__text--warn {
		color: #fdba74;
	}

	.mirror__pick select {
		width: 100%;
		padding: 0.35rem 0.5rem;
		border-radius: 0.4rem;
		border: 1px solid #334155;
		background: #0b0d12;
		color: #e2e8f0;
		font-size: 0.76rem;
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding-top: 0.5rem;
		border-top: 1px solid #1e242f;
	}

	.group__title {
		margin: 0;
		font-size: 0.66rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #64748b;
	}

	.deck {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}

	.deck__row,
	.xfade {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-inline-size: 0;
	}

	.deck__name {
		flex: 0 0 3.6rem;
		font-size: 0.72rem;
		font-weight: 800;
		color: #e2e8f0;
	}

	.num {
		flex: 0 0 auto;
		min-inline-size: 2.4rem;
		font-size: 0.74rem;
		font-weight: 700;
		color: #e2e8f0;
		font-variant-numeric: tabular-nums;
		text-align: end;
	}

	.bar,
	.xfade__track {
		position: relative;
		flex: 1 1 auto;
		min-inline-size: 3rem;
		height: 0.4rem;
		border-radius: 999px;
		background: #1e293b;
	}

	.bar__fill {
		position: absolute;
		inset-block: 0;
		inset-inline-start: 0;
		border-radius: inherit;
		background: #fb923c;
	}

	.xfade__end {
		font-size: 0.62rem;
		font-weight: 700;
		color: #64748b;
	}

	.xfade__thumb {
		position: absolute;
		top: 50%;
		width: 0.7rem;
		height: 0.7rem;
		border-radius: 50%;
		background: #fdba74;
		border: 2px solid #10141b;
		transform: translate(-50%, -50%);
	}

	.state {
		flex: 0 0 auto;
		font-size: 0.68rem;
		font-weight: 800;
		color: #94a3b8;
	}

	.state--on {
		color: #fdba74;
	}

	.deck__chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.chip {
		padding: 0.12rem 0.4rem;
		border-radius: 0.3rem;
		border: 1px solid #2e3543;
		background: #151a22;
		color: #94a3b8;
		font-size: 0.64rem;
		font-weight: 700;
		line-height: 1.3;
		font-variant-numeric: tabular-nums;
	}

	.chip--hold {
		border-style: dashed;
	}

	.chip--on {
		border-color: #fdba74;
		border-style: solid;
		background: #ea580c;
		color: #fff;
	}

	.fx {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: 0.72rem;
		font-variant-numeric: tabular-nums;
	}

	.fx th,
	.fx td {
		padding: 0.18rem 0.2rem;
		text-align: end;
		border-bottom: 1px solid #1a1f29;
	}

	.fx thead th {
		font-size: 0.62rem;
		font-weight: 700;
		color: #64748b;
	}

	.fx th:first-child {
		width: 3.6rem;
		text-align: start;
	}

	.fx tbody th {
		font-weight: 800;
		color: #e2e8f0;
	}

	.fx td {
		color: #cbd5e1;
	}
</style>
