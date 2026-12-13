/**
 * @file validate-changelog.mjs
 * @description Keeps the version pill honest. The header pill shows `version` from
 * package.json and links to the What's new page (/changelog/), which renders CHANGELOG.md.
 * Run by `npm run check`; the rules live in src/lib/changelog/ (unit-tested):
 * 1. CHANGELOG.md uses only the Markdown the page can show (`markdown.js`), every line placed.
 * 2. Releases go newest first, one bump at a time, dated in order, with no TODOs left by
 *    `npm run bump`, and `#12`-style links point at this repository (`checks.js`).
 * 3. package.json, package-lock.json and the newest release name the same version.
 * 4. Every merge to main deploys, so a branch that changes anything besides documentation
 *    compared to main has to carry a newer version than main, and keep main's releases.
 *    Documentation is Markdown outside src/ and static/, and anything under docs/
 *    (`isDocsPath`): a branch that only touches it needs no bump. The base is `origin/main`
 *    (set CHANGELOG_BASE to change it); without it (no remote, a shallow clone) this step is
 *    skipped and says so.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseChangelog } from '../src/lib/changelog/markdown.js';
import {
	checkBump,
	checkReleases,
	checkVersions,
	linksPullRequest
} from '../src/lib/changelog/checks.js';
import { repoSlug } from '../src/lib/changelog/present.js';
import { REPO_URL } from '../src/lib/site.js';

const CHANGELOG = 'CHANGELOG.md';
const BASE = process.env.CHANGELOG_BASE || 'origin/main';
const repo = repoSlug(REPO_URL);
const today = new Date().toISOString().slice(0, 10);

const readJson = (file) => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));

/** Runs git; returns its trimmed stdout, or null if git or the ref isn't there. */
function git(...args) {
	try {
		return execFileSync('git', args, {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();
	} catch {
		return null;
	}
}

const markdown = fs.readFileSync(path.resolve(CHANGELOG), 'utf8');
const { releases, problems } = parseChangelog(markdown);
problems.push(...checkReleases(releases, { today, repo }));

const pkg = readJson('package.json');
const lock = fs.existsSync('package-lock.json') ? readJson('package-lock.json') : null;
const lockVersions = lock ? [lock.version, lock.packages?.['']?.version].filter(Boolean) : [];
problems.push(...checkVersions({ packageVersion: pkg.version, lockVersions, newest: releases[0] }));

// ── Bump check against the base branch ────────────────────────────────────────
let bumpNote;
const baseCommit = git('rev-parse', '--verify', '--quiet', `${BASE}^{commit}`);
const mergeBase = baseCommit && git('merge-base', 'HEAD', BASE);
const basePackage = baseCommit && git('show', `${BASE}:package.json`);
if (!mergeBase || !basePackage) {
	bumpNote = `bump check skipped (${BASE} isn’t available here)`;
} else {
	const baseVersion = JSON.parse(basePackage).version;
	// Committed and uncommitted changes to tracked files since this branch left the base.
	const changed = (git('diff', '--name-only', mergeBase, '--') ?? '').split('\n').filter(Boolean);
	const baseChangelog = git('show', `${BASE}:${CHANGELOG}`);
	const baseReleases = baseChangelog
		? parseChangelog(baseChangelog).releases.map((r) => r.version)
		: [];
	const bump = checkBump({
		version: pkg.version,
		baseRef: BASE,
		baseVersion,
		changed,
		releases,
		baseReleases
	});
	problems.push(...bump.problems);
	bumpNote = {
		unchanged: `no changes compared to ${BASE}`,
		'docs-only': `only documentation changed compared to ${BASE}, so no bump needed`,
		bumped: `bumped from ${baseVersion} on ${BASE}`,
		'not-bumped': `not bumped from ${baseVersion} on ${BASE}`,
		skipped: `bump check skipped (no comparable version on ${BASE})`
	}[bump.status];
}

if (problems.length > 0) {
	console.error(`❌ ${CHANGELOG} and the version have ${problems.length} problem(s):`);
	for (const { file, line, message } of problems) {
		const where = file ?? (line ? `${CHANGELOG}:${line}` : CHANGELOG);
		console.error(`   • ${where}: ${message}`);
	}
	console.error('   The format and the release steps are in README.md, under “Releases”.');
	process.exit(1);
}

const newest = releases[0];
if (!linksPullRequest(newest, repo)) {
	console.warn(
		`⚠ ${newest.version} doesn’t link its pull request yet: add it to the entry once the PR is open.`
	);
}
console.log(
	`✔ Validated ${CHANGELOG}: ${releases.length} releases (${releases.at(-1).version} → ${newest.version}), and package.json and package-lock.json are at ${pkg.version}; ${bumpNote}.`
);
