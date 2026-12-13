// @ts-check
/**
 * @file markdown.js
 * @description Reads and writes CHANGELOG.md, the release log behind the What's new page.
 *
 * The page renders the file as data, so it accepts a small, strict subset of Markdown and
 * reports every line it can't place instead of silently dropping it:
 *
 *   # Changelog                               ← free-form intro, up to the first release
 *   ## [1.2.3] - 2026-12-01 - Short title     ← one heading per release, newest first
 *   One summary paragraph (optional).
 *   ### Added                                 ← Added, Changed, Deprecated, Removed, Fixed, Security
 *   - One change per item; continuation lines are indented.
 *
 * Inline: `code`, **bold**, [text](https://…) and backslash escapes. Links to a GitHub pull
 * request, issue or commit carry a `ref`, which the page shows as a chip.
 *
 * Shared by the What's new page, `scripts/validate-changelog.mjs` and `scripts/bump-version.mjs`.
 */

import { parseVersion } from './semver.js';

/** @typedef {import('./semver.js').BumpKind} BumpKind */
/** @typedef {'Added' | 'Changed' | 'Deprecated' | 'Removed' | 'Fixed' | 'Security'} ChangeType */
/** A pull request, issue or commit on GitHub. @typedef {{ repo: string, kind: 'pr' | 'issue' | 'commit', id: string }} Ref */
/** @typedef {{ type: 'text', text: string } | { type: 'code', text: string }} Leaf */
/** @typedef {{ type: 'link', href: string, ref: Ref | null, children: Leaf[] }} Link */
/** @typedef {{ type: 'strong', children: (Leaf | Link)[] }} Strong */
/** @typedef {Leaf | Link | Strong} Inline */
/** Markdown source and its parsed inline content. @typedef {{ text: string, content: Inline[], line: number }} Prose */
/** @typedef {{ type: ChangeType, items: Prose[], line: number }} Section */
/**
 * @typedef {object} Release
 * @property {string} version MAJOR.MINOR.PATCH
 * @property {string} date YYYY-MM-DD, the day it reached the site (UTC)
 * @property {string} title
 * @property {Prose | null} summary
 * @property {Section[]} sections
 * @property {number} line The release heading's line in CHANGELOG.md.
 */
/** `line` is a CHANGELOG.md line unless `file` names another file. @typedef {{ message: string, line?: number, file?: string }} Problem */

/** Keep a Changelog's change types, in its order. @type {readonly ChangeType[]} */
export const CHANGE_TYPES = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'];

/** What `npm run bump` leaves for you to replace. */
export const PLACEHOLDER = /\bTODO\b/;

export const MAX_TITLE_LENGTH = 60;

/**
 * @param {Release} release
 * @returns {Prose[]} The release's summary (if any) and every item, in order.
 */
export function releaseProse(release) {
	return [
		...(release.summary ? [release.summary] : []),
		...release.sections.flatMap((s) => s.items)
	];
}

/**
 * @param {Release} release
 * @returns {boolean} Whether a TODO from `npm run bump` is still in the title or the notes.
 */
export function hasPlaceholder(release) {
	return (
		PLACEHOLDER.test(release.title) || releaseProse(release).some((p) => PLACEHOLDER.test(p.text))
	);
}

// ── Inline Markdown ───────────────────────────────────────────────────────────

// Backslash-escaped ASCII punctuation is parked in the Private Use Area while scanning, so an
// escaped \* or \` is never read as syntax. Code spans keep the backslash, as in CommonMark.
const ESCAPED = /\\([!-/:-@[-`{-~])/g;
const PARKED = /[-]/g;

/** @type {(markdown: string) => string} */
const park = (markdown) =>
	markdown.replace(ESCAPED, (_, ch) => String.fromCharCode(0xe000 + ch.charCodeAt(0)));

/** @type {(parked: string, prefix?: string) => string} */
const unpark = (parked, prefix = '') =>
	parked.replace(PARKED, (ch) => prefix + String.fromCharCode(ch.charCodeAt(0) - 0xe000));

// Capture groups, the same in every pattern: 1 code, 2 link text, 3 link URL, 4 bold text.
const CODE = '`([^`]+)`';
const LINK = '\\[([^\\]]+)\\]\\(([^()\\s]+)\\)';
const STRONG = '\\*\\*(.+?)\\*\\*';
const IN_LINK = new RegExp(CODE, 'g');
const IN_STRONG = new RegExp(`${CODE}|${LINK}`, 'g');
const TOP_LEVEL = new RegExp(`${CODE}|${LINK}|${STRONG}`, 'g');

const GITHUB_REF =
	/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues|commit)\/([0-9a-f]{7,40}|[1-9]\d*)\/?$/;

/**
 * @param {string} href
 * @returns {Ref | null} The pull request, issue or commit a GitHub URL points at.
 */
export function classifyRef(href) {
	const match = GITHUB_REF.exec(href);
	if (!match) return null;
	const [, repo, path, id] = match;
	if (path === 'commit') return /^[0-9a-f]{7,40}$/.test(id) ? { repo, kind: 'commit', id } : null;
	if (!/^[1-9]\d*$/.test(id)) return null;
	return { repo, kind: path === 'pull' ? 'pr' : 'issue', id };
}

/**
 * @template T
 * @param {string} parked
 * @param {RegExp} pattern
 * @param {(match: RegExpExecArray) => T} build
 * @returns {(T | Leaf)[]}
 */
function scan(parked, pattern, build) {
	/** @type {(T | Leaf)[]} */
	const out = [];
	let last = 0;
	for (const match of parked.matchAll(pattern)) {
		if (match.index > last)
			out.push({ type: 'text', text: unpark(parked.slice(last, match.index)) });
		out.push(build(match));
		last = match.index + match[0].length;
	}
	if (last < parked.length) out.push({ type: 'text', text: unpark(parked.slice(last)) });
	return out;
}

/** @type {(match: RegExpExecArray) => Leaf} */
const code = (match) => ({ type: 'code', text: unpark(match[1], '\\') });

/** @type {(match: RegExpExecArray) => Link} */
const link = (match) => {
	const href = unpark(match[3]);
	return { type: 'link', href, ref: classifyRef(href), children: scan(match[2], IN_LINK, code) };
};

/** @type {(match: RegExpExecArray) => Leaf | Link} */
const codeOrLink = (match) => (match[1] !== undefined ? code(match) : link(match));

/** @type {(match: RegExpExecArray) => Inline} */
const inline = (match) =>
	match[4] === undefined
		? codeOrLink(match)
		: { type: 'strong', children: scan(match[4], IN_STRONG, codeOrLink) };

/**
 * Parses one line of inline Markdown. Never fails: anything that isn't `code`, **bold** or a
 * [link](url) stays text (`scripts/validate-changelog.mjs` reports leftovers like a stray `).
 * @param {string} markdown
 * @returns {Inline[]}
 */
export function parseInline(markdown) {
	return scan(park(markdown), TOP_LEVEL, inline);
}

/**
 * @param {readonly Inline[]} content
 * @returns {string} The text a reader sees, without the Markdown.
 */
export function toPlainText(content) {
	return content
		.map((node) => ('children' in node ? toPlainText(node.children) : node.text))
		.join('');
}

// ── CHANGELOG.md ──────────────────────────────────────────────────────────────

const HEADING = /^##(\s|$)/;
const RELEASE_HEADING = /^## \[([^\]]*)\] - (\S+) - (.+)$/;
const HEADING_FORMAT = '“## [1.2.3] - 2026-12-01 - Short title”';
const UNSUPPORTED =
	/^(#|>|```|~~~|\||<|!\[|\[[^\]]*\]:|[*+]\s|\d+[.)]\s|-{3,}$|\*{3,}$|_{3,}$|={3,}$)/;
const NESTED_LIST = /^\s+([-*+]|\d+[.)])\s/;

/**
 * @param {string} text
 * @returns {boolean} Whether `text` is a real calendar date written YYYY-MM-DD.
 */
export function isIsoDate(text) {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (!match) return false;
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const date = new Date(Date.UTC(year, month - 1, day));
	return (
		date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
	);
}

/**
 * @param {string} line A `## ` line.
 * @param {number} n Its line number.
 * @param {(line: number, message: string) => void} report
 * @returns {{ release: Release, valid: boolean }}
 */
function readHeading(line, n, report) {
	/** @type {Release} */
	const release = { version: '', date: '', title: '', summary: null, sections: [], line: n };
	if (/^##\s+\[?unreleased\b/i.test(line)) {
		report(
			n,
			'there is no “Unreleased” section: every merge to main ships, so give the changes a version (`npm run bump -- minor`)'
		);
		return { release, valid: false };
	}
	const match = RELEASE_HEADING.exec(line);
	if (!match) {
		report(n, `release headings look like ${HEADING_FORMAT}`);
		return { release, valid: false };
	}
	release.version = match[1];
	release.date = match[2];
	release.title = match[3].trim();
	let valid = true;
	if (!parseVersion(release.version)) {
		report(n, `“${release.version}” isn’t a MAJOR.MINOR.PATCH version (${HEADING_FORMAT})`);
		valid = false;
	}
	if (!isIsoDate(release.date)) {
		report(n, `“${release.date}” isn’t a real date written YYYY-MM-DD (${HEADING_FORMAT})`);
		valid = false;
	}
	if (/[`*[\]]/.test(release.title)) report(n, 'keep the release title plain text (no Markdown)');
	if (release.title.length > MAX_TITLE_LENGTH) {
		report(n, `keep the release title to ${MAX_TITLE_LENGTH} characters; the summary has room`);
	}
	return { release, valid };
}

/**
 * Reads CHANGELOG.md. A release whose heading is malformed is reported and left out of
 * `releases`, so the page only ever renders well-formed ones.
 * @param {string} markdown
 * @returns {{ releases: Release[], problems: Problem[] }}
 */
export function parseChangelog(markdown) {
	/** @type {Release[]} */
	const releases = [];
	/** @type {Problem[]} */
	const problems = [];
	/** @type {(line: number, message: string) => void} */
	const report = (line, message) => {
		problems.push({ line, message });
	};

	/** @type {Release | null} */
	let release = null;
	let releaseIsValid = false;
	/** @type {Section | null} */
	let section = null;
	/** @type {Prose | null} */
	let item = null;
	/** @type {Prose | null} */
	let paragraph = null;

	const closeParagraph = () => {
		if (paragraph && release) {
			if (release.summary) report(paragraph.line, 'keep the summary to one paragraph');
			else release.summary = paragraph;
		}
		paragraph = null;
	};

	const closeRelease = () => {
		closeParagraph();
		if (!release) return;
		if (release.summary) release.summary.content = parseInline(release.summary.text);
		for (const s of release.sections) for (const i of s.items) i.content = parseInline(i.text);
		if (releaseIsValid) {
			if (!release.sections.some((s) => s.items.length > 0)) {
				report(
					release.line,
					`${release.version} lists no changes: add a “### Added”, “### Changed” or “### Fixed” section with at least one item`
				);
			}
			for (const s of release.sections) {
				if (s.items.length === 0)
					report(s.line, `“### ${s.type}” in ${release.version} has no items`);
			}
			releases.push(release);
		}
	};

	const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
	for (const [index, raw] of lines.entries()) {
		const n = index + 1;
		const line = raw.trimEnd();
		const text = line.trim();

		if (HEADING.test(line)) {
			closeRelease();
			({ release, valid: releaseIsValid } = readHeading(line, n, report));
			section = null;
			item = null;
			continue;
		}
		// Everything before the first release is a free-form introduction.
		if (!release) continue;

		if (text === '') {
			closeParagraph();
			item = null;
			continue;
		}

		if (line !== line.trimStart()) {
			if (NESTED_LIST.test(line))
				report(n, 'nested lists aren’t shown on the page: keep items flat');
			else if (item) item.text += ` ${text}`;
			else report(n, 'indented text has to continue the list item right above it');
			continue;
		}

		if (/^###(\s|$)/.test(line)) {
			closeParagraph();
			item = null;
			const type = /** @type {ChangeType} */ (text.slice(3).trim());
			// An unknown or repeated heading still collects its items, so they aren't reported too.
			section = { type, items: [], line: n };
			if (!CHANGE_TYPES.includes(type)) {
				report(n, `“### ${type}” isn’t a change type: use ${CHANGE_TYPES.join(', ')}`);
			} else if (release.sections.some((s) => s.type === type)) {
				report(n, `${release.version} has two “### ${type}” sections: merge them`);
			} else {
				release.sections.push(section);
			}
			continue;
		}

		if (line.startsWith('- ')) {
			closeParagraph();
			item = { text: line.slice(2).trim(), content: [], line: n };
			if (section) section.items.push(item);
			else report(n, 'list items go under a “### Added”, “### Changed” or “### Fixed” heading');
			continue;
		}

		if (UNSUPPORTED.test(line)) {
			report(
				n,
				`the page can’t show “${text.slice(0, 24)}”: a release holds a summary paragraph and flat “- ” lists`
			);
		} else if (item) {
			item.text += ` ${text}`; // a lazy continuation of the item above
		} else if (section) {
			report(n, `text under “### ${section.type}” has to be a list item (start it with “- ”)`);
		} else if (paragraph) {
			paragraph.text += ` ${text}`;
		} else {
			paragraph = { text, content: [], line: n };
		}
	}
	closeRelease();

	return { releases, problems: problems.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)) };
}

/**
 * The entry `npm run bump` starts: the heading and a section that fits the kind of bump, with
 * TODOs that `npm run check` refuses until they're replaced.
 * @param {{ version: string, date: string, kind: BumpKind }} release
 * @returns {string}
 */
export function releaseStub({ version, date, kind }) {
	/** @type {Record<BumpKind, ChangeType>} */
	const sectionFor = { major: 'Changed', minor: 'Added', patch: 'Fixed' };
	return [
		`## [${version}] - ${date} - TODO short title`,
		'',
		'TODO: one or two sentences on what this release changes for someone using the cheat sheet.',
		'',
		`### ${sectionFor[kind]}`,
		'',
		'- TODO: one line per change. Link the pull request once it’s open.',
		''
	].join('\n');
}

/**
 * @param {string} markdown CHANGELOG.md
 * @param {string} entry A release, from its heading to its last item.
 * @returns {string} CHANGELOG.md with `entry` as the newest release, right after the intro.
 */
export function insertRelease(markdown, entry) {
	const lines = markdown.split('\n');
	const block = entry.trimEnd().split('\n');
	const at = lines.findIndex((line) => HEADING.test(line));
	if (at === -1) return `${markdown.trimEnd()}\n\n${block.join('\n')}\n`;
	const before = lines.slice(0, at);
	if (before.length > 0 && before[before.length - 1].trim() !== '') before.push('');
	return [...before, ...block, '', ...lines.slice(at)].join('\n');
}
