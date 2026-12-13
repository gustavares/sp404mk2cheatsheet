/**
 * @file version.ts
 * @description The cheat sheet's own version: `version` in package.json, read at build time
 * (only this string is bundled, not the rest of package.json). `npm run check` keeps it equal
 * to the newest release in CHANGELOG.md, so the header pill and the What's new page agree.
 * Not to be confused with v5.50, the SP-404MKII firmware the tips are checked against.
 */
import { version } from '../../package.json';

export const APP_VERSION: string = version;
