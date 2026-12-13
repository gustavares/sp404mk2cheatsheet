// @ts-check
/**
 * @file checks.js
 * @description The rules `scripts/validate-changelog.mjs` enforces on top of the CHANGELOG.md
 * grammar (`markdown.js`), so the version pill and the What's new page can't drift apart:
 * 1. Releases: newest first, each exactly one bump after the one below it, dated in order and
 *    not in the future, with no TODOs left from `npm run bump`, and inline Markdown the page
 *    can render. `#12`-style links point at this repository's pull request or issue 12.
 * 2. Versions: package.json, package-lock.json and the newest release agree.
 * 3. Bump: a branch that changes anything besides documentation compared to main carries a
 *    newer version than main, and keeps main's releases. Documentation (`isDocsPath`) never
 *    reaches the site, so a branch that only touches it needs no new version.
 */

import { BUMP_KINDS, bumpKind, bumpVersion, compareVersions, parseVersion } from './semver.js';
import { PLACEHOLDER, releaseProse, toPlainText } from './markdown.js';

/** @typedef {import('./markdown.js').Release} Release */
/** @typedef {import('./markdown.js').Problem} Problem */
/** @typedef {import('./markdown.js').Prose} Prose */
/** @typedef {import('./markdown.js').Inline} Inline */
/** @typedef {import('./markdown.js').Link} Link */

const SHORT_SHA = /^[0-9a-f]{7,40}$/;

/**
 * @param {string} iso YYYY-MM-DD
 * @param {number} days
 * @returns {string} YYYY-MM-DD
 */
export function addDays(iso, days) {
	const [year, month, day] = iso.split('-').map(Number);
	return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Visits every node, depth first.
 * @param {readonly Inline[]} content
 * @param {(node: Inline) => void} visit
 */
function walk(content, visit) {
	for (const node of content) {
		visit(node);
		if ('children' in node) walk(node.children, visit);
	}
}

/**
 * @param {Prose} prose
 * @param {string} repo `owner/name` of this repository on GitHub.
 * @returns {string[]} What's wrong with one line of inline Markdown.
 */
export function inlineProblems(prose, repo) {
	/** @type {string[]} */
	const found = [];
	walk(prose.content, (node) => {
		if (node.type === 'text') {
			if (node.text.includes('`')) found.push('a ` has no closing `');
			if (node.text.includes('**')) found.push('a ** has no closing **');
			if (/\]\(/.test(node.text)) found.push('a link is broken: write it as [text](https://…)');
			if (/https?:\/\//.test(node.text)) found.push('bare URL: write it as [text](https://…)');
		}
		if (node.type === 'link') found.push(...linkProblems(node, repo));
	});
	return found;
}

/**
 * @param {Link} link
 * @param {string} repo
 * @returns {string[]}
 */
function linkProblems(link, repo) {
	if (!/^https:\/\/\S+$/.test(link.href)) {
		return [`“${link.href}” isn’t an https:// URL: the page only shows absolute links`];
	}
	const label = toPlainText(link.children);
	const ownRef = link.ref && link.ref.repo === repo ? link.ref : null;
	const issueNumber = /^#(\d+)$/.exec(label)?.[1];
	if (issueNumber !== undefined) {
		const ok = ownRef !== null && ownRef.kind !== 'commit' && ownRef.id === issueNumber;
		return ok ? [] : [`“${label}” has to link to pull request or issue ${issueNumber} of ${repo}`];
	}
	if (SHORT_SHA.test(label)) {
		const ok = ownRef !== null && ownRef.kind === 'commit' && ownRef.id.startsWith(label);
		return ok ? [] : [`“${label}” has to link to that commit of ${repo}`];
	}
	return [];
}

/**
 * @param {readonly Release[]} releases Newest first, as `parseChangelog` returns them.
 * @param {{ today: string, repo: string }} options `today` is YYYY-MM-DD (UTC); `repo` is
 *   `owner/name`.
 * @returns {Problem[]}
 */
export function checkReleases(releases, { today, repo }) {
	if (releases.length === 0) return [{ line: 1, message: 'CHANGELOG.md has no releases' }];
	/** @type {Problem[]} */
	const problems = [];
	const latestDate = addDays(today, 1); // a day of slack for time zones
	for (const [i, release] of releases.entries()) {
		const { version, date, line } = release;
		const older = releases[i + 1];
		if (older) {
			const order = compareVersions(version, older.version);
			if (order === 0) {
				problems.push({ line, message: `${version} is listed twice` });
			} else if (order < 0) {
				problems.push({
					line,
					message: `releases go newest first, but ${version} is above ${older.version}`
				});
			} else if (!bumpKind(older.version, version)) {
				const [patch, minor, major] = [...BUMP_KINDS]
					.reverse()
					.map((kind) => bumpVersion(older.version, kind));
				problems.push({
					line,
					message: `${older.version} → ${version} skips a version: after ${older.version} comes ${patch}, ${minor} or ${major}`
				});
			}
			if (date < older.date) {
				problems.push({
					line,
					message: `${version} is dated ${date}, before ${older.version} (${older.date})`
				});
			}
		}
		if (date > latestDate) {
			problems.push({ line, message: `${version} is dated ${date}, after today (${today})` });
		}

		if (PLACEHOLDER.test(release.title)) {
			problems.push({ line, message: `${version}: replace the TODO title left by npm run bump` });
		}
		for (const p of releaseProse(release)) {
			if (PLACEHOLDER.test(p.text)) {
				problems.push({ line: p.line, message: 'replace the TODO left by npm run bump' });
			}
			for (const message of new Set(inlineProblems(p, repo)))
				problems.push({ line: p.line, message });
		}
	}
	return problems.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
}

/**
 * @param {Release} release
 * @param {string} repo
 * @returns {boolean} Whether the release links one of this repository's pull requests.
 */
export function linksPullRequest(release, repo) {
	let found = false;
	for (const p of releaseProse(release)) {
		walk(p.content, (node) => {
			if (node.type === 'link' && node.ref?.repo === repo && node.ref.kind === 'pr') found = true;
		});
	}
	return found;
}

/**
 * @param {{ packageVersion: string, lockVersions: readonly string[], newest: Release | undefined }} input
 *   `lockVersions`: the root versions recorded in package-lock.json.
 * @returns {Problem[]}
 */
export function checkVersions({ packageVersion, lockVersions, newest }) {
	if (!parseVersion(packageVersion)) {
		return [
			{ file: 'package.json', message: `“${packageVersion}” isn’t a MAJOR.MINOR.PATCH version` }
		];
	}
	/** @type {Problem[]} */
	const problems = [];
	if (newest && newest.version !== packageVersion) {
		problems.push(
			compareVersions(packageVersion, newest.version) > 0
				? {
						file: 'package.json',
						message: `package.json is at ${packageVersion}, but the newest release in CHANGELOG.md is ${newest.version}: add a “## [${packageVersion}] - YYYY-MM-DD - Title” entry above it`
					}
				: {
						line: newest.line,
						message: `CHANGELOG.md’s newest release is ${newest.version}, but package.json is at ${packageVersion}: run \`npm version ${newest.version} --no-git-tag-version\` (or start over with \`npm run bump\`)`
					}
		);
	}
	const stale = lockVersions.find((v) => v !== packageVersion);
	if (stale !== undefined) {
		problems.push({
			file: 'package-lock.json',
			message: `package-lock.json says ${stale}, package.json says ${packageVersion}: run \`npm install --package-lock-only\` (npm run bump updates both)`
		});
	}
	return problems;
}

/**
 * Whether a file is documentation, which never reaches the site: Markdown anywhere except
 * `src/` and `static/` (whose files the site ships), and anything under `docs/` (the pinned
 * manual manifest and its notes, read only by the validators). CHANGELOG.md counts too:
 * rewording an entry needs no new version, and a new entry without a bump still fails
 * `checkVersions`.
 * @param {string} file A path relative to the repository root, with forward slashes (as git
 *   prints it).
 * @returns {boolean}
 */
export function isDocsPath(file) {
	if (file.startsWith('docs/')) return true;
	return /\.md$/i.test(file) && !/^(src|static)\//.test(file);
}

/**
 * `docs-only`: every changed file is documentation (`isDocsPath`). `skipped`: a version on
 * either side isn't MAJOR.MINOR.PATCH (`checkVersions` reports this branch's; the base's is
 * the base's problem).
 * @typedef {'unchanged' | 'docs-only' | 'bumped' | 'not-bumped' | 'skipped'} BumpStatus
 */

/**
 * The rule that keeps every merge on its own version: the site deploys on every push to main,
 * so a branch that changes anything besides documentation has to carry a newer version than
 * main does.
 * @param {object} input
 * @param {string} input.version package.json's version on this branch.
 * @param {string} input.baseRef The branch compared against, e.g. `origin/main`.
 * @param {string} input.baseVersion package.json's version there.
 * @param {readonly string[]} input.changed Files this branch changes, relative to the repo root.
 * @param {readonly Release[]} input.releases This branch's releases.
 * @param {readonly string[]} [input.baseReleases] The versions CHANGELOG.md lists on the base.
 * @returns {{ status: BumpStatus, problems: Problem[] }}
 */
export function checkBump({ version, baseRef, baseVersion, changed, releases, baseReleases = [] }) {
	const listed = new Set(releases.map((r) => r.version));
	/** @type {Problem[]} */
	const problems = baseReleases
		.filter((v) => !listed.has(v))
		.map((v) => ({
			message: `${v} is released on ${baseRef} but missing from CHANGELOG.md: released entries stay`
		}));

	if (changed.length === 0) return { status: 'unchanged', problems };
	const shipped = changed.filter((file) => !isDocsPath(file));
	if (shipped.length === 0) return { status: 'docs-only', problems };
	if (!parseVersion(version) || !parseVersion(baseVersion)) return { status: 'skipped', problems };
	if (compareVersions(version, baseVersion) > 0) return { status: 'bumped', problems };

	const sample = shipped.slice(0, 3).join(', ') + (shipped.length > 3 ? ', …' : '');
	problems.push({
		file: 'package.json',
		message:
			`this branch changes ${shipped.length} file${shipped.length === 1 ? '' : 's'} besides documentation (${sample}), but its version ${version} isn’t newer than ${baseVersion} on ${baseRef}. ` +
			'Every merge to main deploys the site, so it gets its own version: run `npm run bump -- patch` (a fix), `minor` (a feature) or `major`, then describe the change in CHANGELOG.md.'
	});
	return { status: 'not-bumped', problems };
}
