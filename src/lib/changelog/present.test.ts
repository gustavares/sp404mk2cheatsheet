import { describe, expect, it } from 'vitest';
import { parseInline, type Link } from './markdown.js';
import {
	formatDate,
	isUnseen,
	refChipLabel,
	refDescription,
	releaseAnchor,
	repoSlug
} from './present.js';

const REPO = 'gustavares/sp404mk2cheatsheet';
const URL_BASE = `https://github.com/${REPO}`;

/** The first link in a line of inline Markdown. */
function firstLink(markdown: string): Link {
	const node = parseInline(markdown).find((n) => n.type === 'link');
	if (!node || node.type !== 'link') throw new Error(`no link in ${markdown}`);
	return node;
}

describe('formatDate', () => {
	it('prints day, short month and year, the same in every time zone', () => {
		expect(formatDate('2026-11-29')).toBe('29 Nov 2026');
		expect(formatDate('2026-01-01')).toBe('1 Jan 2026');
		expect(formatDate('2026-12-31')).toBe('31 Dec 2026');
	});
});

describe('releaseAnchor', () => {
	it('prefixes the version so the id starts with a letter', () => {
		expect(releaseAnchor('0.12.0')).toBe('v0.12.0');
	});
});

describe('isUnseen', () => {
	it('marks releases newer than the last version this browser saw', () => {
		expect(isUnseen('0.13.0', '0.12.0')).toBe(true);
		expect(isUnseen('0.12.0', '0.12.0')).toBe(false);
		expect(isUnseen('0.11.1', '0.12.0')).toBe(false);
	});

	it('marks nothing on a first visit or with a stored value it didn’t write', () => {
		expect(isUnseen('0.13.0', null)).toBe(false);
		expect(isUnseen('0.13.0', '')).toBe(false);
		expect(isUnseen('0.13.0', 'v0.12')).toBe(false);
		expect(isUnseen('0.13.0', '{"version":"0.12.0"}')).toBe(false);
	});
});

describe('reference chips', () => {
	it('label this repository’s #N and short-hash links', () => {
		const pr = firstLink(`([#12](${URL_BASE}/pull/12))`);
		const issue = firstLink(`fixes [#11](${URL_BASE}/issues/11)`);
		const commit = firstLink(
			`[\`6b545af\`](${URL_BASE}/commit/6b545af144638cb379bb9a021d0b5f8f3568ba35)`
		);
		expect([pr, issue, commit].map((l) => refChipLabel(l, REPO))).toEqual([
			'#12',
			'#11',
			'6b545af'
		]);
		expect([pr, issue, commit].map(refDescription)).toEqual([
			'Pull request #12',
			'Issue #11',
			'Commit 6b545af'
		]);
	});

	it('leave other links as links', () => {
		const prose = firstLink(`[the pull request](${URL_BASE}/pull/12)`);
		const elsewhere = firstLink('[#3](https://github.com/cntrvsy/sp404mk2cheatsheet/issues/3)');
		const plain = firstLink('[sp404mk2cheatsheet](https://github.com/cntrvsy/sp404mk2cheatsheet)');
		expect([prose, elsewhere, plain].map((l) => refChipLabel(l, REPO))).toEqual([null, null, null]);
		expect(refDescription(plain)).toBe('sp404mk2cheatsheet');
	});
});

describe('repoSlug', () => {
	it('reads owner/name from a repository URL', () => {
		expect(repoSlug('https://github.com/gustavares/sp404mk2cheatsheet')).toBe(REPO);
		expect(repoSlug('https://github.com/gustavares/sp404mk2cheatsheet/')).toBe(REPO);
	});
});
