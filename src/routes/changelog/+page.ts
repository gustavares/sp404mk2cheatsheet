import changelog from '../../../CHANGELOG.md?raw';
import { parseChangelog } from '#lib/changelog/markdown.js';
import type { PageLoad } from './$types';

/**
 * CHANGELOG.md is the release log; the page renders it as data. It's parsed when the page is
 * prerendered, and a malformed file fails the build instead of shipping a page with gaps
 * (`npm run check` reports the same problems earlier, with line numbers).
 */
export const load: PageLoad = () => {
	const { releases, problems } = parseChangelog(changelog);
	if (problems.length > 0 || releases.length === 0) {
		const first = problems[0];
		throw new Error(
			first
				? `CHANGELOG.md:${first.line}: ${first.message} (run npm run validate:changelog)`
				: 'CHANGELOG.md has no releases'
		);
	}
	return { releases };
};
