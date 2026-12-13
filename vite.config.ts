import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// Unit tests for the pure modules and stores (`npm test`). They run in Node: no DOM, no Web Audio.
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node'
	},
	plugins: [
		sveltekit({
			inspector: {
				toggleKeyCombo: 'alt-x',
				showToggleButton: 'always',
				toggleButtonPos: 'bottom-right'
			},

			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			adapter: adapter({
				pages: 'build',
				assets: 'build',
				fallback: '404.html',
				precompress: false,
				strict: true
			}),

			paths: {
				base: (process.argv.includes('dev') ? '' : (process.env.BASE_PATH ?? '')) as
					'' | `/${string}`
			}
		})
	]
});
