/**
 * Monitor: the SP's live USB input played through this computer's audio output, ported from the
 * S-1 cheat sheet. It is one branch off the input, input → gain → output, with nothing in between
 * (no worklet, no buffer), so it adds no delay beyond the browser's own audio input and output.
 * The analysers hang off the input itself, never off this branch. The branch only exists while
 * the monitor plays: an idle monitor leaves nothing connected to the output.
 */

/** Time constant of the fade in and out (s): settled in ~20 ms, so it feels instant but can't click. */
export const MONITOR_FADE = 0.005;
/** After a fade-out, wait this long before disconnecting (ms; 12 time constants, below −100 dB). */
export const MONITOR_RELEASE_MS = 60;

/**
 * Plays one input node at a time through its context's output. `play(node)` connects it and fades
 * in; `play(null)` fades out, then disconnects the branch. Calling `play` again while a fade runs
 * carries on from the current level.
 */
export class MonitorRoute {
	readonly #ctx: BaseAudioContext;
	#gain: GainNode | null = null;
	/** The node feeding the gain (still connected while it fades out). */
	#input: AudioNode | null = null;
	#release: ReturnType<typeof setTimeout> | undefined;

	constructor(ctx: BaseAudioContext) {
		this.#ctx = ctx;
	}

	/** Whether the branch is connected to the output (fading out included). */
	get connected(): boolean {
		return this.#gain !== null;
	}

	play(input: AudioNode | null) {
		if (!input) {
			this.#fadeOut();
			return;
		}
		clearTimeout(this.#release);
		this.#release = undefined;
		let gain = this.#gain;
		if (!gain) {
			gain = this.#ctx.createGain();
			gain.gain.value = 0;
			gain.connect(this.#ctx.destination);
			this.#gain = gain;
		}
		if (this.#input !== input) {
			if (this.#input) unplug(this.#input, gain);
			input.connect(gain);
			this.#input = input;
		}
		gain.gain.setTargetAtTime(1, this.#ctx.currentTime, MONITOR_FADE);
	}

	/** Disconnects at once, without a fade (the context is closing). */
	close() {
		clearTimeout(this.#release);
		this.#release = undefined;
		this.#disconnect();
	}

	#fadeOut() {
		const gain = this.#gain;
		if (!gain || this.#release !== undefined) return;
		gain.gain.setTargetAtTime(0, this.#ctx.currentTime, MONITOR_FADE);
		this.#release = setTimeout(() => {
			this.#release = undefined;
			this.#disconnect();
		}, MONITOR_RELEASE_MS);
	}

	#disconnect() {
		if (this.#input && this.#gain) unplug(this.#input, this.#gain);
		this.#gain?.disconnect();
		this.#gain = null;
		this.#input = null;
	}
}

/** Disconnects `from` → `to` if that connection is still there (the input may be gone already). */
function unplug(from: AudioNode, to: AudioNode) {
	try {
		from.disconnect(to);
	} catch {
		// already disconnected
	}
}
