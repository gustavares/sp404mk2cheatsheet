import { describe, expect, it } from 'vitest';
import {
	classifyRef,
	hasPlaceholder,
	insertRelease,
	isIsoDate,
	parseChangelog,
	parseInline,
	releaseStub,
	toPlainText
} from './markdown.js';

const REPO = 'https://github.com/gustavares/sp404mk2cheatsheet';

/** A changelog with an intro and the given release blocks. */
const changelog = (...releases: string[]) =>
	['# Changelog', '', 'Intro text, ignored by the page.', '', ...releases].join('\n');

const messages = (markdown: string) => parseChangelog(markdown).problems.map((p) => p.message);

describe('parseInline', () => {
	it('keeps plain text as one text node', () => {
		expect(parseInline('Turn FREQ down; pad [2] is the lowest C.')).toEqual([
			{ type: 'text', text: 'Turn FREQ down; pad [2] is the lowest C.' }
		]);
	});

	it('reads code, bold and links, in any order', () => {
		expect(
			parseInline('Run `npm run bump`, then **describe** it ([docs](https://x.dev/a)).')
		).toEqual([
			{ type: 'text', text: 'Run ' },
			{ type: 'code', text: 'npm run bump' },
			{ type: 'text', text: ', then ' },
			{ type: 'strong', children: [{ type: 'text', text: 'describe' }] },
			{ type: 'text', text: ' it (' },
			{
				type: 'link',
				href: 'https://x.dev/a',
				ref: null,
				children: [{ type: 'text', text: 'docs' }]
			},
			{ type: 'text', text: ').' }
		]);
	});

	it('reads code inside link text and links and code inside bold', () => {
		const [commit] = parseInline(
			`[\`6b545af\`](${REPO}/commit/6b545af144638cb379bb9a021d0b5f8f3568ba35)`
		);
		expect(commit).toMatchObject({
			type: 'link',
			children: [{ type: 'code', text: '6b545af' }],
			ref: { kind: 'commit', id: '6b545af144638cb379bb9a021d0b5f8f3568ba35' }
		});
		expect(parseInline(`**Export \`.mid\` ([#6](${REPO}/issues/6))**`)).toMatchObject([
			{
				type: 'strong',
				children: [
					{ type: 'text', text: 'Export ' },
					{ type: 'code', text: '.mid' },
					{ type: 'text', text: ' (' },
					{ type: 'link', ref: { kind: 'issue', id: '6' } },
					{ type: 'text', text: ')' }
				]
			}
		]);
	});

	it('treats code spans as literal, so Markdown inside them stays text', () => {
		expect(parseInline('`**not bold** [x](y)`')).toEqual([
			{ type: 'code', text: '**not bold** [x](y)' }
		]);
	});

	it('honours backslash escapes outside code, and keeps them inside code', () => {
		expect(parseInline('\\*\\*not bold\\*\\* and \\`not code\\`')).toEqual([
			{ type: 'text', text: '**not bold** and `not code`' }
		]);
		expect(parseInline('`a\\*b`')).toEqual([{ type: 'code', text: 'a\\*b' }]);
	});

	it('leaves broken Markdown as text for the validator to report', () => {
		expect(parseInline('a `stray tick and **open bold')).toEqual([
			{ type: 'text', text: 'a `stray tick and **open bold' }
		]);
	});

	it('flattens to what a reader sees', () => {
		expect(toPlainText(parseInline(`**Studio → Recorder** ([#7](${REPO}/issues/7))`))).toBe(
			'Studio → Recorder (#7)'
		);
	});
});

describe('classifyRef', () => {
	it('recognises pull requests, issues and commits', () => {
		expect(classifyRef(`${REPO}/pull/12`)).toEqual({
			repo: 'gustavares/sp404mk2cheatsheet',
			kind: 'pr',
			id: '12'
		});
		expect(classifyRef(`${REPO}/issues/11/`)).toEqual({
			repo: 'gustavares/sp404mk2cheatsheet',
			kind: 'issue',
			id: '11'
		});
		expect(classifyRef('https://github.com/cntrvsy/sp404mk2cheatsheet/commit/4ad7a7a')).toEqual({
			repo: 'cntrvsy/sp404mk2cheatsheet',
			kind: 'commit',
			id: '4ad7a7a'
		});
	});

	it('ignores everything else', () => {
		for (const href of [
			REPO,
			`${REPO}/blob/main/README.md`,
			`${REPO}/pull/12/files`,
			`${REPO}/pull/0`,
			`${REPO}/commit/xyz1234`,
			'http://github.com/gustavares/sp404mk2cheatsheet/pull/12',
			'https://example.com/pull/12'
		]) {
			expect(classifyRef(href), href).toBeNull();
		}
	});
});

describe('isIsoDate', () => {
	it('accepts real dates only', () => {
		expect(isIsoDate('2026-11-29')).toBe(true);
		expect(isIsoDate('2028-02-29')).toBe(true);
		for (const text of ['2026-02-29', '2026-13-01', '2026-11-31', '2026-1-05', '29/11/2026', '']) {
			expect(isIsoDate(text), text).toBe(false);
		}
	});
});

describe('parseChangelog', () => {
	it('reads releases, summaries, sections and wrapped items', () => {
		const { releases, problems } = parseChangelog(
			changelog(
				'## [0.2.0] - 2026-11-27 - Patch library',
				'',
				'Save sounds and send them back.',
				'Second line of the same summary.',
				'',
				'### Added',
				'',
				'- **Patches**: save the current sound',
				'  and recall it later.',
				'- Export as JSON.',
				'',
				'### Fixed',
				'- A bug.',
				'',
				'## [0.1.0] - 2026-11-26 - First release',
				'',
				'### Added',
				'',
				'- The cheat sheet.'
			)
		);
		expect(problems).toEqual([]);
		expect(releases.map((r) => [r.version, r.date, r.title, r.line])).toEqual([
			['0.2.0', '2026-11-27', 'Patch library', 5],
			['0.1.0', '2026-11-26', 'First release', 19]
		]);
		const [latest, first] = releases;
		expect(latest.summary?.text).toBe(
			'Save sounds and send them back. Second line of the same summary.'
		);
		expect(latest.sections.map((s) => s.type)).toEqual(['Added', 'Fixed']);
		expect(latest.sections[0].items.map((i) => [i.text, i.line])).toEqual([
			['**Patches**: save the current sound and recall it later.', 12],
			['Export as JSON.', 14]
		]);
		expect(latest.sections[0].items[0].content[0]).toEqual({
			type: 'strong',
			children: [{ type: 'text', text: 'Patches' }]
		});
		expect(first.summary).toBeNull();
	});

	it('reads Windows line endings and a lazily wrapped item', () => {
		const { releases, problems } = parseChangelog(
			changelog('## [1.0.0] - 2026-01-01 - T', '### Added', '- one', 'two').replace(/\n/g, '\r\n')
		);
		expect(problems).toEqual([]);
		expect(releases[0].sections[0].items[0].text).toBe('one two');
	});

	it('explains malformed headings and leaves those releases out', () => {
		const { releases, problems } = parseChangelog(
			changelog(
				'## [Unreleased]',
				'### Added',
				'- pending',
				'## 0.3.0 - 2026-11-28',
				'### Added',
				'- no brackets',
				'## [0.2] - 2026-11-27 - Short version',
				'### Added',
				'- x',
				'## [0.1.0] - 2026-02-30 - Bad date',
				'### Added',
				'- x'
			)
		);
		expect(releases).toEqual([]);
		expect(problems.map((p) => p.line)).toEqual([5, 8, 11, 14]);
		expect(problems[0].message).toMatch(/no “Unreleased” section/);
		expect(problems[1].message).toMatch(/release headings look like/);
		expect(problems[2].message).toMatch(/“0\.2” isn’t a MAJOR\.MINOR\.PATCH version/);
		expect(problems[3].message).toMatch(/“2026-02-30” isn’t a real date/);
	});

	it('wants plain, short titles', () => {
		expect(
			messages(changelog('## [1.0.0] - 2026-01-01 - The `code` title', '### Added', '- x'))
		).toEqual(['keep the release title plain text (no Markdown)']);
		expect(
			messages(changelog(`## [1.0.0] - 2026-01-01 - ${'x'.repeat(61)}`, '### Added', '- x'))[0]
		).toMatch(/60 characters/);
	});

	it('reports unknown, repeated and empty sections, and releases with no changes', () => {
		expect(
			messages(
				changelog(
					'## [0.2.0] - 2026-11-27 - A',
					'### Improved',
					'- unknown type',
					'### Added',
					'- one',
					'### Added',
					'- two',
					'### Fixed',
					'',
					'## [0.1.0] - 2026-11-26 - B',
					'Just a summary.'
				)
			)
		).toEqual([
			'“### Improved” isn’t a change type: use Added, Changed, Deprecated, Removed, Fixed, Security',
			'0.2.0 has two “### Added” sections: merge them',
			'“### Fixed” in 0.2.0 has no items',
			'0.1.0 lists no changes: add a “### Added”, “### Changed” or “### Fixed” section with at least one item'
		]);
	});

	it('reports every line the page couldn’t show', () => {
		const lines = messages(
			changelog(
				'## [1.0.0] - 2026-01-01 - T',
				'Summary one.',
				'',
				'Summary two.',
				'- an item before any section',
				'### Added',
				'- fine',
				'  - nested',
				'',
				'  indented after a blank line',
				'Loose text under a section, after a blank line.',
				'#### Deeper heading',
				'> quote',
				'```',
				'| table |',
				'1. ordered',
				'* star bullet',
				'---',
				'[1.0.0]: https://example.com'
			)
		);
		expect(lines).toEqual([
			'keep the summary to one paragraph',
			'list items go under a “### Added”, “### Changed” or “### Fixed” heading',
			'nested lists aren’t shown on the page: keep items flat',
			'indented text has to continue the list item right above it',
			'text under “### Added” has to be a list item (start it with “- ”)',
			...[
				'#### Deeper heading',
				'> quote',
				'```',
				'| table |',
				'1. ordered',
				'* star bullet',
				'---',
				'[1.0.0]: https://example.com'
			].map(
				(text) =>
					`the page can’t show “${text.slice(0, 24)}”: a release holds a summary paragraph and flat “- ” lists`
			)
		]);
	});

	it('ignores everything in the introduction', () => {
		const { releases, problems } = parseChangelog(
			[
				'# Changelog',
				'',
				'> anything',
				'- goes',
				'```',
				'',
				'## [1.0.0] - 2026-01-01 - T',
				'### Added',
				'- x'
			].join('\n')
		);
		expect(problems).toEqual([]);
		expect(releases).toHaveLength(1);
	});
});

describe('releaseStub and insertRelease', () => {
	const existing = changelog('## [0.1.0] - 2026-11-26 - First', '', '### Added', '', '- x', '');

	it('start the right section for the bump, with TODOs', () => {
		expect(releaseStub({ version: '0.1.1', date: '2026-11-27', kind: 'patch' })).toContain(
			'### Fixed'
		);
		expect(releaseStub({ version: '0.2.0', date: '2026-11-27', kind: 'minor' })).toContain(
			'### Added'
		);
		expect(releaseStub({ version: '1.0.0', date: '2026-11-27', kind: 'major' })).toContain(
			'### Changed'
		);
	});

	it('put the new entry first, after the introduction, and it parses', () => {
		const stub = releaseStub({ version: '0.2.0', date: '2026-11-27', kind: 'minor' });
		const updated = insertRelease(existing, stub);
		expect(
			updated.startsWith(
				'# Changelog\n\nIntro text, ignored by the page.\n\n## [0.2.0] - 2026-11-27 - TODO'
			)
		).toBe(true);
		expect(updated).toContain('\n\n## [0.1.0] - 2026-11-26 - First');
		const { releases, problems } = parseChangelog(updated);
		expect(problems).toEqual([]);
		expect(releases.map((r) => r.version)).toEqual(['0.2.0', '0.1.0']);
		expect(hasPlaceholder(releases[0])).toBe(true);
		expect(hasPlaceholder(releases[1])).toBe(false);
	});

	it('append to a changelog that has no releases yet', () => {
		const updated = insertRelease(
			'# Changelog\n\nIntro.',
			releaseStub({ version: '0.1.0', date: '2026-11-26', kind: 'minor' })
		);
		expect(updated.startsWith('# Changelog\n\nIntro.\n\n## [0.1.0]')).toBe(true);
		expect(parseChangelog(updated).releases).toHaveLength(1);
	});

	it('add a blank line when the introduction runs right up to the first release', () => {
		const updated = insertRelease(
			'# Changelog\n## [0.1.0] - 2026-11-26 - First\n### Added\n- x\n',
			'## [0.1.1] - 2026-11-27 - Fix\n### Fixed\n- y'
		);
		expect(updated).toBe(
			'# Changelog\n\n## [0.1.1] - 2026-11-27 - Fix\n### Fixed\n- y\n\n## [0.1.0] - 2026-11-26 - First\n### Added\n- x\n'
		);
	});
});
