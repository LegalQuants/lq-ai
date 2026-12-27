/**
 * Helpers for the source checks on Admin pages. The decisions themselves are
 * unit-tested in gates.test.ts; these checks pin that each page reaches its
 * request only through those decisions.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROUTES = resolve(__dirname, '../../../../routes/lq-ai/admin');

export function adminSource(path: string): string {
	return readFileSync(resolve(ROUTES, path), 'utf8');
}

/** The body of a top-level `function`/`async function` in a page script: from its line to its closing tab-brace. */
export function functionBody(source: string, signature: string): string {
	const start = source.indexOf(signature);
	if (start === -1) throw new Error(`no ${signature}`);
	const end = source.indexOf('\n\t}\n', start);
	if (end === -1) throw new Error(`no end for ${signature}`);
	return source.slice(start, end + 3);
}

/** How many times `needle` appears in `source`. */
export function count(source: string, needle: string): number {
	return source.split(needle).length - 1;
}

/** The script block of a Svelte page, without the markup. */
export function scriptOf(source: string): string {
	const start = source.indexOf('<script');
	const end = source.indexOf('</script>');
	return source.slice(start, end);
}
