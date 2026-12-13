// @ts-check
/**
 * @file semver.js
 * @description The part of Semantic Versioning the release log needs: plain MAJOR.MINOR.PATCH
 * versions (no pre-release or build tags), compared and bumped.
 *
 * Shared by the What's new page, `scripts/validate-changelog.mjs` and `scripts/bump-version.mjs`.
 */

/** @typedef {'major' | 'minor' | 'patch'} BumpKind */
/** @typedef {{ major: number, minor: number, patch: number }} Version */

/** @type {readonly BumpKind[]} */
export const BUMP_KINDS = ['major', 'minor', 'patch'];

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * @param {string} text
 * @returns {Version | null} null unless `text` is exactly MAJOR.MINOR.PATCH (no leading zeros).
 */
export function parseVersion(text) {
	const match = VERSION.exec(text);
	if (!match) return null;
	return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** @param {string} text */
function requireVersion(text) {
	const version = parseVersion(text);
	if (!version) throw new Error(`“${text}” is not a MAJOR.MINOR.PATCH version`);
	return version;
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} -1, 0 or 1. Sort newest first with `(a, b) => compareVersions(b, a)`.
 */
export function compareVersions(a, b) {
	const x = requireVersion(a);
	const y = requireVersion(b);
	return Math.sign(x.major - y.major || x.minor - y.minor || x.patch - y.patch);
}

/**
 * @param {string} version
 * @param {BumpKind} kind
 * @returns {string} The next version: major resets minor and patch, minor resets patch.
 */
export function bumpVersion(version, kind) {
	const { major, minor, patch } = requireVersion(version);
	if (kind === 'major') return `${major + 1}.0.0`;
	if (kind === 'minor') return `${major}.${minor + 1}.0`;
	if (kind === 'patch') return `${major}.${minor}.${patch + 1}`;
	throw new Error(`Unknown bump “${kind}”: use major, minor or patch`);
}

/**
 * Which single bump turns `from` into `to`.
 * @param {string} from
 * @param {string} to
 * @returns {BumpKind | null} null when `to` isn't exactly one bump after `from`.
 */
export function bumpKind(from, to) {
	return BUMP_KINDS.find((kind) => bumpVersion(from, kind) === to) ?? null;
}
