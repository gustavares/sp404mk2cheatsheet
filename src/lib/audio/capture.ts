/**
 * Raw recording of the audio input with an AudioWorklet "tap", ported from the S-1 cheat sheet:
 * every sample of every channel, unprocessed, handed to `onBlock` in blocks as it arrives. Unlike
 * the S-1's, it keeps nothing itself, so a long take never sits in memory as floats: the jam
 * recorder encodes each block as it comes. The tap has no outputs, so it is never connected to
 * the speakers. Monitor (monitor.ts) is a separate branch off the same input, so what it plays
 * never reaches a tap.
 */

export interface AudioCapture {
	readonly sampleRate: number;
	/** Frames handed to `onBlock` so far. */
	readonly frames: number;
	/** The input's AudioContext has closed (listening stopped): no more audio will come. */
	readonly ended: boolean;
	/**
	 * Stops recording. Resolves once the last block has been handed to `onBlock`, or at once when
	 * the input has gone away.
	 */
	stop(): Promise<void>;
}

export interface CaptureOptions {
	/** Called with each new block of samples (one array per channel), in order. */
	onBlock: (channels: Float32Array[]) => void;
}

const PROCESSOR = 'sp404-capture-tap';
const BLOCK_FRAMES = 2048;

// Runs on the audio thread. Collects render quanta into blocks and posts copies; on 'flush' it
// posts what's left, then 'done', and stops processing.
const PROCESSOR_SOURCE = `
class CaptureTap extends AudioWorkletProcessor {
	constructor() {
		super();
		this.size = ${BLOCK_FRAMES};
		this.fill = 0;
		this.buffers = null;
		this.on = true;
		this.port.onmessage = (event) => {
			if (event.data !== 'flush') return;
			this.flush();
			this.on = false;
			this.port.postMessage('done');
		};
	}
	flush() {
		if (this.buffers && this.fill > 0) {
			this.port.postMessage(this.buffers.map((b) => b.slice(0, this.fill)));
		}
		this.fill = 0;
	}
	process(inputs) {
		if (!this.on) return false;
		const input = inputs[0];
		if (input && input.length > 0) {
			const n = input[0].length;
			if (!this.buffers || this.buffers.length !== input.length || this.fill + n > this.size) {
				this.flush();
				if (!this.buffers || this.buffers.length !== input.length) {
					this.buffers = input.map(() => new Float32Array(this.size));
				}
			}
			for (let c = 0; c < input.length; c++) this.buffers[c].set(input[c], this.fill);
			this.fill += n;
		}
		return true;
	}
}
registerProcessor('${PROCESSOR}', CaptureTap);
`;

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

function ensureProcessor(ctx: BaseAudioContext): Promise<void> {
	let ready = loaded.get(ctx);
	if (!ready) {
		const url = URL.createObjectURL(new Blob([PROCESSOR_SOURCE], { type: 'text/javascript' }));
		ready = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
		loaded.set(ctx, ready);
	}
	return ready;
}

/**
 * Creates a capture tap on `ctx`. `connect` attaches it to the current input (and is called
 * again by the owner whenever the input changes); `release` is called once it has stopped.
 */
export async function createCapture(
	ctx: AudioContext,
	connect: (node: AudioWorkletNode) => void,
	release: (node: AudioWorkletNode) => void,
	options: CaptureOptions
): Promise<AudioCapture> {
	await ensureProcessor(ctx);
	const node = new AudioWorkletNode(ctx, PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 0 });
	let frames = 0;
	let finish: (() => void) | null = null;
	node.port.onmessage = (event: MessageEvent<Float32Array[] | 'done'>) => {
		if (event.data === 'done') {
			finish?.();
			return;
		}
		frames += event.data[0]?.length ?? 0;
		options.onBlock(event.data);
	};
	connect(node);

	let stopped: Promise<void> | null = null;
	return {
		sampleRate: ctx.sampleRate,
		get frames() {
			return frames;
		},
		get ended() {
			return ctx.state === 'closed';
		},
		stop() {
			stopped ??= new Promise<void>((resolve) => {
				const done = () => {
					clearTimeout(timer);
					finish = null;
					node.port.onmessage = null;
					node.disconnect();
					release(node);
					resolve();
				};
				// If the audio thread has gone (context closed), don't wait for it.
				const timer = setTimeout(done, ctx.state === 'running' ? 1000 : 0);
				finish = done;
				node.port.postMessage('flush');
			});
			return stopped;
		}
	};
}
