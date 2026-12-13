import { describe, expect, it } from 'vitest';
import changelogSource from '../../../CHANGELOG.md?raw';
import { version as packageVersion } from '../../../package.json';
import { REPO_URL } from '../site.js';
import {
	addDays,
	checkBump,
	checkReleases,
	checkVersions,
	isDocsPath,
	linksPullRequest
} from './checks.js';
import { parseChangelog, type Release } from './markdown.js';

const REPO = 'gustavares/sp404mk2cheatsheet';
const TODAY = '2026-12-01';

/** Parses releases written as [version, date, items...] tuples, newest first. */
function releases(...entries: [string, string, ...string[]][]): Release[] {
	const markdown = entries
		.map(([version, date, ...items]) =>
			[
				`## [${version}] - ${date} - Title`,
				'',
				'### Added',
				'',
				...items.map((i) => `- ${i}`),
				''
			].join('\n')
		)
		.join('\n');
	const parsed = parseChangelog(`# Changelog\n\n${markdown}`);
	expect(parsed.problems).toEqual([]);
	return parsed.releases;
}

const check = (list: Release[]) =>
	checkReleases(list, { today: TODAY, repo: REPO }).map((p) => p.message);

describe('addDays', () => {
	it('crosses months and years in UTC', () => {
		expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
	});
});

describe('checkReleases', () => {
	it('accepts one bump at a time, newest first, with same-day releases', () => {
		expect(
			check(
				releases(
					['1.0.0', '2026-11-30', 'major'],
					['0.12.0', '2026-11-29', 'minor'],
					['0.11.1', '2026-11-29', 'patch'],
					['0.11.0', '2026-11-27', 'first']
				)
			)
		).toEqual([]);
	});

	it('wants at least one release', () => {
		expect(checkReleases([], { today: TODAY, repo: REPO })).toEqual([
			{ line: 1, message: 'CHANGELOG.md has no releases' }
		]);
	});

	it('catches releases out of order, listed twice, or skipping a version', () => {
		expect(check(releases(['0.11.0', '2026-11-29', 'x'], ['0.12.0', '2026-11-28', 'y']))).toEqual([
			'releases go newest first, but 0.11.0 is above 0.12.0'
		]);
		expect(check(releases(['0.12.0', '2026-11-29', 'x'], ['0.12.0', '2026-11-28', 'y']))).toEqual([
			'0.12.0 is listed twice'
		]);
		expect(check(releases(['0.14.0', '2026-11-29', 'x'], ['0.12.0', '2026-11-28', 'y']))).toEqual([
			'0.12.0 → 0.14.0 skips a version: after 0.12.0 comes 0.12.1, 0.13.0 or 1.0.0'
		]);
	});

	it('catches dates out of order and dates in the future (with a day of slack)', () => {
		expect(check(releases(['0.12.0', '2026-11-27', 'x'], ['0.11.0', '2026-11-28', 'y']))).toEqual([
			'0.12.0 is dated 2026-11-27, before 0.11.0 (2026-11-28)'
		]);
		expect(check(releases(['0.12.0', '2026-12-02', 'x']))).toEqual([]);
		expect(check(releases(['0.12.0', '2026-12-03', 'x']))).toEqual([
			'0.12.0 is dated 2026-12-03, after today (2026-12-01)'
		]);
	});

	it('refuses the TODOs npm run bump leaves', () => {
		const { releases: list } = parseChangelog(
			[
				'## [0.2.0] - 2026-11-27 - TODO short title',
				'TODO: a summary.',
				'### Added',
				'- TODO: one line per change.',
				'- A TODOS list is not a placeholder.'
			].join('\n')
		);
		expect(check(list)).toEqual([
			'0.2.0: replace the TODO title left by npm run bump',
			'replace the TODO left by npm run bump',
			'replace the TODO left by npm run bump'
		]);
	});

	it('reports Markdown the page would show as raw text', () => {
		expect(
			check(
				releases([
					'0.1.0',
					'2026-11-26',
					'a `stray tick',
					'an **open bold',
					'a [broken] (link)](x',
					'see https://example.com'
				])
			)
		).toEqual([
			'a ` has no closing `',
			'a ** has no closing **',
			'a link is broken: write it as [text](https://…)',
			'bare URL: write it as [text](https://…)'
		]);
	});

	it('wants absolute https links, and #N or commit links that match their URL', () => {
		const issue = `https://github.com/${REPO}/issues/11`;
		const sha = '6b545af144638cb379bb9a021d0b5f8f3568ba35';
		expect(
			check(
				releases([
					'0.1.0',
					'2026-11-26',
					`fine: [#12](https://github.com/${REPO}/pull/12), [#11](${issue}), [\`6b545af\`](https://github.com/${REPO}/commit/${sha})`,
					'fine: [the upstream project](https://github.com/cntrvsy/sp404mk2cheatsheet)',
					'[the README](./README.md)',
					`[#12](${issue})`,
					'[#3](https://github.com/cntrvsy/sp404mk2cheatsheet/issues/3)',
					`[\`1234567\`](https://github.com/${REPO}/commit/${sha})`
				])
			)
		).toEqual([
			'“./README.md” isn’t an https:// URL: the page only shows absolute links',
			`“#12” has to link to pull request or issue 12 of ${REPO}`,
			`“#3” has to link to pull request or issue 3 of ${REPO}`,
			`“1234567” has to link to that commit of ${REPO}`
		]);
	});
});

describe('linksPullRequest', () => {
	it('looks for this repository’s pull requests, not issues or commits', () => {
		const [withPr] = releases([
			'0.2.0',
			'2026-11-27',
			`x ([#12](https://github.com/${REPO}/pull/12))`
		]);
		const [withIssue] = releases([
			'0.2.0',
			'2026-11-27',
			`x ([#13](https://github.com/${REPO}/issues/13))`
		]);
		expect(linksPullRequest(withPr, REPO)).toBe(true);
		expect(linksPullRequest(withIssue, REPO)).toBe(false);
		expect(linksPullRequest(withPr, 'someone/else')).toBe(false);
	});
});

describe('checkVersions', () => {
	const [newest] = releases(['0.13.0', '2026-12-01', 'x']);

	it('passes when package.json, the lockfile and the newest release agree', () => {
		expect(
			checkVersions({ packageVersion: '0.13.0', lockVersions: ['0.13.0', '0.13.0'], newest })
		).toEqual([]);
	});

	it('says which side is behind', () => {
		const [ahead] = checkVersions({ packageVersion: '0.14.0', lockVersions: [], newest });
		expect(ahead.file).toBe('package.json');
		expect(ahead.message).toMatch(
			/package\.json is at 0\.14\.0, but the newest release in CHANGELOG\.md is 0\.13\.0/
		);
		const [behind] = checkVersions({ packageVersion: '0.12.0', lockVersions: [], newest });
		expect(behind.line).toBe(newest.line);
		expect(behind.message).toMatch(/npm version 0\.13\.0 --no-git-tag-version/);
	});

	it('catches a stale lockfile and a version that isn’t one', () => {
		expect(
			checkVersions({ packageVersion: '0.13.0', lockVersions: ['0.13.0', '0.12.0'], newest })
		).toEqual([
			{
				file: 'package-lock.json',
				message:
					'package-lock.json says 0.12.0, package.json says 0.13.0: run `npm install --package-lock-only` (npm run bump updates both)'
			}
		]);
		expect(checkVersions({ packageVersion: 'v0.13', lockVersions: [], newest })[0].message).toMatch(
			/isn’t a MAJOR\.MINOR\.PATCH version/
		);
	});
});

describe('isDocsPath', () => {
	it('counts Markdown outside the shipped app, and everything under docs/', () => {
		for (const file of [
			'README.md',
			'AGENTS.md',
			'CLAUDE.md',
			'GEMINI.md',
			'CHANGELOG.md',
			'NOTES.MD',
			'docs/reference/README.md',
			'docs/reference/sources.json',
			'docs/images/panel.png',
			'.github/pull_request_template.md',
			'.github/ISSUE_TEMPLATE/bug.md',
			'.gemini/skills/sp404-reference/SKILL.md'
		]) {
			expect(isDocsPath(file), file).toBe(true);
		}
	});

	it('leaves out everything the site or the checks run on', () => {
		for (const file of [
			'src/routes/+page.svelte',
			'src/lib/data/tips.json',
			'src/lib/data/notes.md',
			'static/robots.txt',
			'static/help.md',
			'package.json',
			'package-lock.json',
			'vite.config.ts',
			'scripts/validate-changelog.mjs',
			'.github/workflows/deploy.yml',
			'.gemini/settings.json',
			'LICENSE',
			'mydocs/notes.txt',
			'README.md.orig'
		]) {
			expect(isDocsPath(file), file).toBe(false);
		}
	});
});

describe('checkBump', () => {
	const current = releases(['0.13.0', '2026-12-01', 'x'], ['0.12.0', '2026-11-29', 'y']);
	const base = {
		baseRef: 'origin/main',
		baseVersion: '0.12.0',
		releases: current,
		baseReleases: ['0.12.0']
	};

	it('passes a branch with no changes, or that only edits CHANGELOG.md', () => {
		expect(checkBump({ ...base, version: '0.12.0', changed: [] })).toEqual({
			status: 'unchanged',
			problems: []
		});
		expect(checkBump({ ...base, version: '0.12.0', changed: ['CHANGELOG.md'] })).toEqual({
			status: 'docs-only',
			problems: []
		});
	});

	it('passes a branch that only changes documentation, without a bump', () => {
		const docs = [
			'README.md',
			'AGENTS.md',
			'CLAUDE.md',
			'GEMINI.md',
			'CHANGELOG.md',
			'docs/reference/README.md',
			'docs/reference/sources.json',
			'.github/pull_request_template.md',
			'.gemini/skills/sp404-reference/SKILL.md'
		];
		expect(checkBump({ ...base, version: '0.12.0', changed: docs })).toEqual({
			status: 'docs-only',
			problems: []
		});
		// Bumping anyway is fine too.
		expect(
			checkBump({
				...base,
				version: '0.13.0',
				changed: ['README.md', 'CHANGELOG.md', 'package.json', 'package-lock.json']
			}).status
		).toBe('bumped');
	});

	it('still wants a bump when anything besides documentation changes, and names it', () => {
		const { status, problems } = checkBump({
			...base,
			version: '0.12.0',
			changed: ['README.md', 'docs/reference/README.md', 'src/lib/site.js', 'AGENTS.md']
		});
		expect(status).toBe('not-bumped');
		expect(problems).toHaveLength(1);
		expect(problems[0].message).toMatch(
			/changes 1 file besides documentation \(src\/lib\/site\.js\), but its version 0\.12\.0/
		);
		for (const file of ['src/lib/data/notes.md', 'static/help.md', '.gemini/settings.json']) {
			expect(checkBump({ ...base, version: '0.12.0', changed: [file] }).status, file).toBe(
				'not-bumped'
			);
		}
	});

	it('passes a branch that bumped past the base', () => {
		expect(
			checkBump({
				...base,
				version: '0.13.0',
				changed: ['src/routes/+page.svelte', 'CHANGELOG.md']
			})
		).toEqual({
			status: 'bumped',
			problems: []
		});
	});

	it('fails a branch that changes something but keeps (or lowers) the version', () => {
		for (const version of ['0.12.0', '0.11.1']) {
			const { status, problems } = checkBump({
				...base,
				version,
				changed: ['src/routes/+page.svelte']
			});
			expect(status).toBe('not-bumped');
			expect(problems).toHaveLength(1);
			expect(problems[0].file).toBe('package.json');
			expect(problems[0].message).toMatch(
				new RegExp(
					`changes 1 file besides documentation \\(src/routes/\\+page\\.svelte\\), but its version ${version} isn’t newer than 0\\.12\\.0 on origin/main`
				)
			);
			expect(problems[0].message).toMatch(/npm run bump -- patch/);
		}
		const many = checkBump({ ...base, version: '0.12.0', changed: ['a', 'b', 'c', 'd'] });
		expect(many.problems[0].message).toMatch(
			/changes 4 files besides documentation \(a, b, c, …\)/
		);
	});

	it('wants every release on the base to stay, even on a docs-only branch', () => {
		for (const [version, changed] of [
			['0.13.0', ['x']],
			['0.12.0', ['CHANGELOG.md']]
		] as const) {
			const { problems } = checkBump({
				...base,
				version,
				changed,
				baseReleases: ['0.12.0', '0.11.1']
			});
			expect(problems.map((p) => p.message)).toEqual([
				'0.11.1 is released on origin/main but missing from CHANGELOG.md: released entries stay'
			]);
		}
	});

	it('skips the comparison when a version isn’t one', () => {
		expect(
			checkBump({ ...base, version: '0.13.0', baseVersion: 'next', changed: ['x'] }).status
		).toBe('skipped');
	});
});

describe('the repository’s own CHANGELOG.md', () => {
	const { releases: list, problems } = parseChangelog(changelogSource);

	it('parses and passes every release check', () => {
		expect(problems).toEqual([]);
		expect(checkReleases(list, { today: list[0].date, repo: REPO })).toEqual([]);
		expect(REPO_URL).toBe(`https://github.com/${REPO}`);
	});

	it('starts at 0.1.0 and ends at the version in package.json', () => {
		expect(list.at(-1)?.version).toBe('0.1.0');
		expect(checkVersions({ packageVersion, lockVersions: [], newest: list[0] })).toEqual([]);
	});

	it('links every backfilled release to its pull request, issue or commit', () => {
		for (const release of list) {
			const refs = [release.summary, ...release.sections.flatMap((s) => s.items)]
				.flatMap((p) => p?.content ?? [])
				.filter((node) => node.type === 'link' && node.ref?.repo === REPO);
			expect(refs.length, release.version).toBeGreaterThan(0);
		}
	});
});
