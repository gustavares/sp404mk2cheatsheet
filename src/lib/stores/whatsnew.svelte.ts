/**
 * @file whatsnew.svelte.ts
 * @description Remembers the last version of the site whose What's new page this browser has
 * opened, so the version pill can show a dot after an update and the page can mark the
 * releases that are new. A first visit records the current version: nothing is "new" to a
 * newcomer. Other tabs follow along through the `storage` event.
 */
import { isUnseen } from '#lib/changelog/present.js';
import { APP_VERSION } from '#lib/version.js';

const STORAGE_KEY = 'sp404-whatsnew-seen-v1';

function read(): string | null {
	try {
		return localStorage.getItem(STORAGE_KEY);
	} catch {
		return null; // storage is blocked (private mode, settings)
	}
}

function write(version: string) {
	try {
		localStorage.setItem(STORAGE_KEY, version);
	} catch {
		// Ignore storage write errors
	}
}

class WhatsNewStore {
	/** The version this browser last saw, or null until `load()` runs. */
	lastSeen = $state<string | null>(null);
	#loaded = false;

	/** Whether the site was updated since this browser last opened What's new. */
	get hasUpdate(): boolean {
		return isUnseen(APP_VERSION, this.lastSeen);
	}

	/**
	 * Reads what this browser saw last. Call it from an effect, after hydration, so the
	 * prerendered HTML (no dot) and the first client render agree.
	 */
	load() {
		if (this.#loaded || typeof window === 'undefined') return;
		this.#loaded = true;
		const stored = read();
		if (stored === null) write(APP_VERSION);
		this.lastSeen = stored ?? APP_VERSION;
		window.addEventListener('storage', (event) => {
			if (event.key === STORAGE_KEY) this.lastSeen = event.newValue ?? APP_VERSION;
		});
	}

	/** The visitor has seen the What's new page for this version. */
	markSeen() {
		this.lastSeen = APP_VERSION;
		write(APP_VERSION);
	}
}

export const whatsNewStore = new WhatsNewStore();
