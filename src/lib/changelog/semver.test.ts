import { describe, expect, it } from 'vitest';
import { bumpKind, bumpVersion, compareVersions, parseVersion } from './semver.js';

describe('parseVersion', () => {
	it('reads MAJOR.MINOR.PATCH', () => {
		expect(parseVersion('0.12.0')).toEqual({ major: 0, minor: 12, patch: 0 });
		expect(parseVersion('10.0.31')).toEqual({ major: 10, minor: 0, patch: 31 });
	});

	it('refuses anything else, including leading zeros and tags', () => {
		for (const text of [
			'1.2',
			'1.2.3.4',
			'v1.2.3',
			'01.2.3',
			'1.02.3',
			'1.2.3-beta',
			'',
			' 1.2.3'
		]) {
			expect(parseVersion(text), text).toBeNull();
		}
	});
});

describe('compareVersions', () => {
	it('compares numerically, not as text', () => {
		expect(compareVersions('0.10.0', '0.9.0')).toBe(1);
		expect(compareVersions('0.9.0', '0.10.0')).toBe(-1);
		expect(compareVersions('0.11.1', '0.11.1')).toBe(0);
		expect(compareVersions('1.0.0', '0.99.99')).toBe(1);
	});

	it('sorts newest first', () => {
		const sorted = ['0.9.0', '0.11.1', '0.10.0', '0.11.0'].sort((a, b) => compareVersions(b, a));
		expect(sorted).toEqual(['0.11.1', '0.11.0', '0.10.0', '0.9.0']);
	});

	it('throws on something that isn’t a version', () => {
		expect(() => compareVersions('1.2', '1.2.0')).toThrow(/MAJOR\.MINOR\.PATCH/);
	});
});

describe('bumpVersion and bumpKind', () => {
	it('resets the lower parts', () => {
		expect(bumpVersion('0.11.1', 'patch')).toBe('0.11.2');
		expect(bumpVersion('0.11.1', 'minor')).toBe('0.12.0');
		expect(bumpVersion('0.11.1', 'major')).toBe('1.0.0');
	});

	it('refuses an unknown bump', () => {
		// @ts-expect-error: not a bump kind
		expect(() => bumpVersion('1.0.0', 'micro')).toThrow(/major, minor or patch/);
	});

	it('names the one bump between two versions, or none', () => {
		expect(bumpKind('0.11.0', '0.11.1')).toBe('patch');
		expect(bumpKind('0.11.1', '0.12.0')).toBe('minor');
		expect(bumpKind('0.12.0', '1.0.0')).toBe('major');
		expect(bumpKind('0.11.0', '0.13.0')).toBeNull(); // skips 0.12.0
		expect(bumpKind('0.11.1', '0.12.1')).toBeNull(); // a minor bump resets the patch
		expect(bumpKind('0.12.0', '0.12.0')).toBeNull();
	});
});
