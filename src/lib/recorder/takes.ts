/**
 * Jam takes kept in IndexedDB (audio is far too big for localStorage): the WAV file and its
 * waveform peaks, ported from the S-1 cheat sheet without the synth sound it kept with each take.
 * The database has a name of its own, since the S-1 cheat sheet may be served from the same site.
 */

export interface Take {
	id: string;
	name: string;
	createdAt: number;
	/** Seconds. */
	duration: number;
	sampleRate: number;
	channelCount: number;
	/** Min/max pairs for drawing (see recorder/peaks.ts). */
	peaks: Float32Array;
	wav: Blob;
}

const DB_NAME = 'sp404-jams';
const STORE = 'takes';

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		if (typeof indexedDB === 'undefined') {
			reject(new Error('IndexedDB is not available'));
			return;
		}
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			if (!request.result.objectStoreNames.contains(STORE)) {
				request.result.createObjectStore(STORE, { keyPath: 'id' });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Couldn’t open IndexedDB'));
	});
}

function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>) {
	return open().then(
		(db) =>
			new Promise<T>((resolve, reject) => {
				const tx = db.transaction(STORE, mode);
				const request = body(tx.objectStore(STORE));
				tx.oncomplete = () => {
					db.close();
					resolve(request.result);
				};
				tx.onerror = tx.onabort = () => {
					db.close();
					reject(tx.error ?? request.error ?? new Error('IndexedDB request failed'));
				};
			})
	);
}

export async function listTakes(): Promise<Take[]> {
	const takes = await run<Take[]>('readonly', (store) => store.getAll() as IDBRequest<Take[]>);
	return takes.sort((a, b) => b.createdAt - a.createdAt);
}

export function saveTake(take: Take): Promise<IDBValidKey> {
	return run('readwrite', (store) => store.put(take));
}

export function deleteTake(id: string): Promise<undefined> {
	return run('readwrite', (store) => store.delete(id));
}
