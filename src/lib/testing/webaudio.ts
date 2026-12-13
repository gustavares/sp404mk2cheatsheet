/**
 * A fake Web Audio graph and a fake SP-404MKII for the unit tests (nothing in the app imports
 * this). Nodes remember their connections, so a test can follow every path from the input to the
 * speakers; contexts resume and close like the browser's, and can hold a resume back to test what
 * happens while it waits. `fakeMediaDevices` stands in for `navigator.mediaDevices` with an SP, a
 * microphone, or both, and can hold the permission prompt open. `FakeWorkletNode` stands in for
 * the recorder's capture tap, and plays its audio thread.
 */

export class FakeNode {
	readonly context: FakeAudioContext;
	readonly kind: string;
	readonly outputs = new Set<FakeNode>();
	readonly inputs = new Set<FakeNode>();

	constructor(context: FakeAudioContext, kind: string) {
		this.context = context;
		this.kind = kind;
		context.nodes.push(this);
	}

	/** A splitter's output index is ignored: the tests follow paths, not channels. */
	connect<T extends FakeNode>(destination: T): T {
		this.outputs.add(destination);
		destination.inputs.add(this);
		return destination;
	}

	/** Like the browser: no argument drops every output; naming a node that isn't connected throws. */
	disconnect(destination?: FakeNode) {
		if (!destination) {
			for (const node of this.outputs) node.inputs.delete(this);
			this.outputs.clear();
			return;
		}
		if (!this.outputs.has(destination)) {
			throw new DOMException('Not connected to that node', 'InvalidAccessError');
		}
		this.outputs.delete(destination);
		destination.inputs.delete(this);
	}
}

/** An AudioParam that remembers what was scheduled on it. */
export class FakeParam {
	value: number;
	readonly automation: { value: number; time: number; timeConstant: number }[] = [];

	constructor(value: number) {
		this.value = value;
	}

	setTargetAtTime(value: number, time: number, timeConstant: number): this {
		this.automation.push({ value, time, timeConstant });
		return this;
	}

	/** Where the level is heading: the newest target, or the value when nothing is scheduled. */
	get target(): number {
		return this.automation.at(-1)?.value ?? this.value;
	}
}

export class FakeGain extends FakeNode {
	readonly gain = new FakeParam(1);

	constructor(context: FakeAudioContext) {
		super(context, 'gain');
	}
}

/** Hears silence: the meter reads zero and every frequency bin is −Infinity dB. */
export class FakeAnalyser extends FakeNode {
	fftSize = 2048;
	smoothingTimeConstant = 0.8;
	minDecibels = -100;
	maxDecibels = -30;

	constructor(context: FakeAudioContext) {
		super(context, 'analyser');
	}

	get frequencyBinCount(): number {
		return this.fftSize / 2;
	}

	getFloatTimeDomainData(buffer: Float32Array) {
		buffer.fill(0);
	}

	getFloatFrequencyData(buffer: Float32Array) {
		buffer.fill(-Infinity);
	}
}

/**
 * An AudioWorkletNode (stub the global `AudioWorkletNode` with it). Its port keeps what it was
 * sent; `post` sends a message from the audio thread, and a 'flush' is answered with 'done', as
 * the capture tap does, while the context runs.
 */
export class FakeWorkletNode extends FakeNode {
	readonly name: string;
	readonly port = {
		onmessage: null as ((event: { data: unknown }) => void) | null,
		sent: [] as unknown[],
		postMessage: (message: unknown) => {
			this.port.sent.push(message);
			if (message === 'flush' && this.context.state === 'running') {
				queueMicrotask(() => this.post('done'));
			}
		}
	};

	constructor(context: FakeAudioContext, name: string) {
		super(context, 'tap');
		this.name = name;
	}

	/** A message from the audio thread: a block of samples, or 'done'. */
	post(data: unknown) {
		this.port.onmessage?.({ data });
	}
}

export class FakeStreamSource extends FakeNode {
	readonly mediaStream: FakeStream;

	constructor(context: FakeAudioContext, stream: FakeStream) {
		super(context, 'input');
		this.mediaStream = stream;
	}
}

type Hold = 'browsers' | 'spec' | null;

export class FakeAudioContext {
	/** The state new contexts start in. */
	static startState: AudioContextState = 'running';
	/** `holdResumes` for new contexts, to hold back the resume of the very first start. */
	static startHold: Hold = null;
	/** Every context created, oldest first (the test resets it). */
	static instances: FakeAudioContext[] = [];
	/** The sample rate of new contexts (the test resets it). */
	static rate = 48000;

	state: AudioContextState;
	readonly sampleRate = FakeAudioContext.rate;
	currentTime = 0;
	/** Loads nothing: the capture tap's module is taken as read. */
	readonly audioWorklet = { addModule: () => Promise.resolve() };
	readonly options: AudioContextOptions;
	/** Every node created on this context, oldest first. */
	readonly nodes: FakeNode[] = [];
	readonly destination: FakeNode;
	resumeCalls = 0;
	/**
	 * Makes resume() wait for `settleResumes()` instead of settling at once. 'browsers': `state`
	 * stays as it is until then, as in Chrome, Firefox and Safari. 'spec': `state` turns
	 * 'running' inside the call, as the Web Audio spec's text has it.
	 */
	holdResumes: Hold;
	/** Chrome rejects a held resume when the context closes; with false it keeps waiting. */
	closeRejectsResumes = true;
	readonly #held: { resolve: () => void; reject: (error: DOMException) => void }[] = [];

	constructor(options: AudioContextOptions = {}) {
		this.options = options;
		this.state = FakeAudioContext.startState;
		this.holdResumes = FakeAudioContext.startHold;
		this.destination = new FakeNode(this, 'destination');
		FakeAudioContext.instances.push(this);
	}

	createAnalyser() {
		return new FakeAnalyser(this);
	}

	createGain() {
		return new FakeGain(this);
	}

	createMediaStreamSource(stream: FakeStream) {
		return new FakeStreamSource(this, stream);
	}

	createChannelSplitter() {
		return new FakeNode(this, 'splitter');
	}

	resume() {
		this.resumeCalls++;
		if (!this.holdResumes) {
			if (this.state !== 'closed') this.state = 'running';
			return Promise.resolve();
		}
		if (this.holdResumes === 'spec' && this.state !== 'closed') this.state = 'running';
		return new Promise<void>((resolve, reject) => this.#held.push({ resolve, reject }));
	}

	/** Settles the resumes held back by `holdResumes` in one go, oldest first: the context runs. */
	settleResumes() {
		if (this.state !== 'closed') this.state = 'running';
		for (const { resolve } of this.#held.splice(0)) resolve();
	}

	close() {
		this.state = 'closed';
		if (this.closeRejectsResumes) {
			for (const { reject } of this.#held.splice(0)) {
				reject(new DOMException('AudioContext is closed.', 'InvalidStateError'));
			}
		}
		return Promise.resolve();
	}

	/** The nodes of one kind, oldest first. */
	nodesOf(kind: string): FakeNode[] {
		return this.nodes.filter((node) => node.kind === kind);
	}
}

/** Whether sound from `from` reaches `to`, following every connection. */
export function reaches(from: FakeNode, to: FakeNode): boolean {
	const seen = new Set<FakeNode>();
	const stack = [from];
	while (stack.length > 0) {
		const node = stack.pop()!;
		if (node === to) return true;
		if (seen.has(node)) continue;
		seen.add(node);
		stack.push(...node.outputs);
	}
	return false;
}

export interface FakeDevice {
	deviceId: string;
	kind: MediaDeviceKind;
	label: string;
}

/** The SP's USB audio as Chrome on macOS is expected to name it (unverified on hardware). */
export const SP_INPUT: FakeDevice = { deviceId: 'sp', kind: 'audioinput', label: 'SP-404MKII' };
export const MIC_INPUT: FakeDevice = {
	deviceId: 'mic',
	kind: 'audioinput',
	label: 'Built-in Microphone'
};
/** Chrome and Edge list the output the computer plays through as "Default - <name>". */
export const SPEAKERS_OUTPUT: FakeDevice = {
	deviceId: 'default',
	kind: 'audiooutput',
	label: 'Default - Built-in Speakers'
};
/** The SP as the computer's sound output, named as the manual's macOS steps do (p. 103). */
export const SP_OUTPUT: FakeDevice = {
	deviceId: 'default',
	kind: 'audiooutput',
	label: 'Default - SP-404MKII-OUT'
};

export class FakeTrack {
	readonly kind = 'audio';
	readonly device: FakeDevice;
	stopped = false;
	readonly #ended = new Set<() => void>();

	constructor(device: FakeDevice) {
		this.device = device;
	}

	get label(): string {
		return this.device.label;
	}

	getSettings(): MediaTrackSettings {
		return { deviceId: this.device.deviceId, channelCount: 2 };
	}

	addEventListener(_type: 'ended', listener: () => void) {
		this.#ended.add(listener);
	}

	removeEventListener(_type: 'ended', listener: () => void) {
		this.#ended.delete(listener);
	}

	stop() {
		this.stopped = true;
	}

	/** The device went away (USB cable pulled). */
	end() {
		for (const listener of [...this.#ended]) listener();
	}
}

export class FakeStream {
	readonly track: FakeTrack;

	constructor(track: FakeTrack) {
		this.track = track;
	}

	getTracks(): FakeTrack[] {
		return [this.track];
	}

	getAudioTracks(): FakeTrack[] {
		return [this.track];
	}
}

/** One getUserMedia call. With `hold`, it waits for the test to answer the permission prompt. */
export interface FakeRequest {
	/** The input asked for by id, or null for the browser's default. */
	readonly wanted: string | null;
	grant(): void;
	deny(name?: string): void;
}

export interface FakeMediaOptions {
	/** Every getUserMedia waits for `grant()` or `deny()` on its request. */
	hold?: boolean;
	/** enumerateDevices hides names and ids until permission is granted, as browsers do. */
	hideLabels?: boolean;
}

/**
 * `navigator.mediaDevices` with these devices. With no deviceId asked for, getUserMedia opens the
 * first input, like the browser's default.
 */
export function fakeMediaDevices(devices: FakeDevice[], options: FakeMediaOptions = {}) {
	const changed = new Set<() => unknown>();
	let granted = !options.hideLabels;
	const media = {
		devices,
		/** Streams handed out, oldest first. */
		streams: [] as FakeStream[],
		/** Every getUserMedia call, oldest first. */
		requests: [] as FakeRequest[],
		getUserMedia(constraints: MediaStreamConstraints): Promise<FakeStream> {
			const audio = typeof constraints.audio === 'object' ? constraints.audio : {};
			const asked = audio.deviceId as ConstrainDOMStringParameters | undefined;
			const wanted = typeof asked?.exact === 'string' ? asked.exact : null;
			return new Promise<FakeStream>((resolve, reject) => {
				let answered = false;
				const request: FakeRequest = {
					wanted,
					grant() {
						if (answered) return;
						answered = true;
						const inputs = media.devices.filter((d) => d.kind === 'audioinput');
						const device = wanted ? inputs.find((d) => d.deviceId === wanted) : inputs[0];
						if (!device) {
							reject(
								new DOMException(
									'No audio input',
									wanted ? 'OverconstrainedError' : 'NotFoundError'
								)
							);
							return;
						}
						granted = true;
						const stream = new FakeStream(new FakeTrack(device));
						media.streams.push(stream);
						resolve(stream);
					},
					deny(name = 'NotAllowedError') {
						if (answered) return;
						answered = true;
						reject(new DOMException('Permission denied', name));
					}
				};
				media.requests.push(request);
				if (!options.hold) request.grant();
			});
		},
		async enumerateDevices(): Promise<MediaDeviceInfo[]> {
			return media.devices.map((d) => {
				const info = granted ? d : { ...d, deviceId: '', label: '' };
				return { ...info, groupId: '', toJSON: () => info };
			});
		},
		addEventListener(_type: 'devicechange', listener: () => unknown) {
			changed.add(listener);
		},
		removeEventListener(_type: 'devicechange', listener: () => unknown) {
			changed.delete(listener);
		},
		/** Something was plugged in or out: fires devicechange and waits for the listeners. */
		async change() {
			for (const listener of [...changed]) await listener();
		}
	};
	return media;
}
