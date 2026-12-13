/**
 * @file bump-version.mjs
 * @description `npm run bump -- <patch|minor|major>`: the release step every pull request that
 * changes more than documentation takes.
 * Bumps `version` in package.json and package-lock.json and starts a dated CHANGELOG.md entry
 * with TODOs, which `npm run check` refuses until you've described the change.
 *   patch: a fix · minor: a feature or anything else you'd announce · major: a big rethink
 */

import fs from 'node:fs';
import path from 'node:path';
import { BUMP_KINDS, bumpVersion } from '../src/lib/changelog/semver.js';
import {
	hasPlaceholder,
	insertRelease,
	parseChangelog,
	releaseStub
} from '../src/lib/changelog/markdown.js';

const CHANGELOG = path.resolve('CHANGELOG.md');
const kind = process.argv[2];

function fail(message) {
	console.error(`❌ ${message}`);
	process.exit(1);
}

if (!BUMP_KINDS.includes(kind)) {
	fail('Usage: npm run bump -- patch (a fix) | minor (a feature) | major (a big rethink)');
}

/** Rewrites a JSON file in its own indentation (both files are plain JSON.stringify output). */
function updateJson(file, update) {
	const text = fs.readFileSync(file, 'utf8');
	const indent = /^[ \t]+/m.exec(text)?.[0] ?? '\t';
	const data = JSON.parse(text);
	update(data);
	fs.writeFileSync(file, `${JSON.stringify(data, null, indent)}\n`);
}

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const markdown = fs.readFileSync(CHANGELOG, 'utf8');
const { releases, problems } = parseChangelog(markdown);
const newest = releases[0];

if (problems.length > 0) {
	fail(`Fix CHANGELOG.md first (npm run validate:changelog lists ${problems.length} problem(s)).`);
}
if (newest && newest.version !== pkg.version) {
	fail(
		`package.json (${pkg.version}) and CHANGELOG.md (${newest.version}) already disagree: was this branch bumped already?`
	);
}
if (newest && hasPlaceholder(newest)) {
	fail(`${newest.version} still has TODOs from a bump: describe that release, or undo the bump.`);
}

const next = bumpVersion(pkg.version, kind);
const date = new Date().toISOString().slice(0, 10);

fs.writeFileSync(CHANGELOG, insertRelease(markdown, releaseStub({ version: next, date, kind })));
updateJson(path.resolve('package.json'), (data) => {
	data.version = next;
});
if (fs.existsSync('package-lock.json')) {
	updateJson(path.resolve('package-lock.json'), (data) => {
		data.version = next;
		if (data.packages?.['']) data.packages[''].version = next;
	});
}

console.log(`✔ ${pkg.version} → ${next} (${kind}) in package.json and package-lock.json.`);
console.log(
	`  Now describe it in CHANGELOG.md under “## [${next}] - ${date}”: replace the TODOs, and link the PR once it’s open.`
);
console.log('  npm run check fails until the TODOs are gone.');
