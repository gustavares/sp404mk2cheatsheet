// @ts-check
/**
 * @file present.js
 * @description What the What's new page and the version pill show, as pure functions.
 * Dates are formatted by hand, not with Intl: the page is prerendered on a UTC build machine
 * and hydrated in your time zone and locale, and both have to print the same text.
 */

import { compareVersions, parseVersion } from './semver.js';
import { toPlainText } from './markdown.js';

/** @typedef {import('./markdown.js').Link} Link */
/** @typedef {import('./markdown.js').Release} Release */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * @param {string} iso YYYY-MM-DD
 * @returns {string} e.g. "29 Nov 2026"
 */
export function formatDate(iso) {
	const [year, month, day] = iso.split('-').map(Number);
	return `${day} ${MONTHS[month - 1]} ${year}`;
}

/**
 * @param {string} version
 * @returns {string} The release's anchor on the page, e.g. "v0.12.0".
 */
export function releaseAnchor(version) {
	return `v${version}`;
}

/**
 * Whether a release is newer than the version this browser last saw on the site. A first visit
 * (`null`) or a stored value that isn't a version never counts, so nobody arrives to a page
 * full of "New" badges.
 * @param {string} version
 * @param {string | null} lastSeen
 * @returns {boolean}
 */
export function isUnseen(version, lastSeen) {
	if (lastSeen === null || !parseVersion(lastSeen) || !parseVersion(version)) return false;
	return compareVersions(version, lastSeen) > 0;
}

/**
 * The short label a reference chip shows, when a link is written as one: `#12` for this
 * repository's pull request or issue 12, or a commit's short hash. Any other link is a link.
 * @param {Link} link
 * @param {string} repo `owner/name`
 * @returns {string | null}
 */
export function refChipLabel(link, repo) {
	if (!link.ref || link.ref.repo !== repo) return null;
	const label = toPlainText(link.children);
	if (link.ref.kind === 'commit') return link.ref.id.startsWith(label) ? label : null;
	return label === `#${link.ref.id}` ? label : null;
}

/**
 * @param {Link} link
 * @returns {string} What a chip's tooltip and accessible name say, e.g. "Pull request #12".
 */
export function refDescription(link) {
	const label = toPlainText(link.children);
	if (link.ref?.kind === 'pr') return `Pull request ${label}`;
	if (link.ref?.kind === 'issue') return `Issue ${label}`;
	if (link.ref?.kind === 'commit') return `Commit ${label}`;
	return label;
}

/**
 * @param {string} url A GitHub repository URL, e.g. "https://github.com/owner/name".
 * @returns {string} "owner/name"
 */
export function repoSlug(url) {
	return new URL(url).pathname.replace(/^\/|\/$/g, '');
}
