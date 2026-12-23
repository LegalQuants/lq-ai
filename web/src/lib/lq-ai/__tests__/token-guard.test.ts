/**
 * Token guard: LQ.AI code must not hard-code colours.
 *
 * ADR 0043 gives the LQ.AI shell one colour vocabulary: the `--lq-*` custom
 * properties defined in `src/lib/lq-ai/styles/practice.css` (and the type
 * tokens in `typography.css`). The interface-redesign work plan (Annex B, P1.1)
 * cleaned the code up to that vocabulary: undefined tokens were defined, inline
 * `var()` fallbacks dropped, exact hex replaced by tokens and Tailwind palette
 * classes replaced by token-backed classes. This test keeps it that way: a new
 * hard-coded colour fails CI the day it is written, so the palette can later be
 * changed in one file.
 *
 * Scanned: every `.svelte`, `.css`, `.ts` and `.js` file under
 * `src/lib/lq-ai` and `src/routes/lq-ai`, except `__tests__/` directories (test
 * files and fixtures assert or carry colours on purpose). Comments are removed
 * before matching (`/* *\/` in CSS and script, `//` in script, `<!-- -->` in
 * markup), so an issue number such as `#282` in a comment is not a colour.
 *
 * Eight rules, each with its own context:
 *
 * 1. No hex colour literal in CSS contexts: `.css` files, `<style>` blocks,
 *    `style="…"` attributes and `style:prop=` values. The token files are where
 *    hex belongs and are not scanned. A `var(--x, fallback)` fallback is removed
 *    first, so a fallback hex counts once, under rule 2. Hex in TypeScript
 *    string literals is out of scope here.
 * 2. No `var(--lq-…, fallback)` anywhere: the token is defined, so the fallback
 *    only hides a typo or a stale value. `components/shared/` is excluded: ADR
 *    0043 lets the primitives carry fallbacks so they render outside the shell.
 * 3. No Tailwind palette colour class (`text-gray-500`, `bg-rose-50`, …) in class
 *    contexts: `class=` attribute values, `class:name` directives, and string
 *    literals in `<script>` blocks and `.ts`/`.js` files (conditional class
 *    names live in ternaries and helper functions).
 * 4. No `dark:` utility in the same class contexts. LQ.AI's dark theme comes
 *    from the `--lq-*` tokens under `data-lq-theme` (ADR 0045 §2), never from
 *    Tailwind's `dark:` variants. The rules are independent, so
 *    `dark:bg-gray-900` counts under 3 and 4. This rule has no allowlist
 *    entries.
 * 5. No retired typography class (`lq-text-label`, `-caption`, `-body-sm`,
 *    `-body`, `-panel-h`, `-page-h`, `-welcome`, and the never-defined
 *    `-section-h` and `-h4`) anywhere outside comments: in markup, CSS
 *    selectors or strings. ADR 0045 §4 migrated them to `LqText` and `LqTitle`.
 *    The `--lq-text-*` colour tokens and the `lq-text-mono` and
 *    `lq-text-truncate` classes that `LqText` emits are not matched. This rule
 *    has no allowlist entries.
 * 6. No colour written as a function or a keyword: `rgb()`, `rgba()`, `hsl()`
 *    and `hsla()` with literal channels, in CSS contexts and in string literals
 *    in `<script>` blocks and `.ts`/`.js` files (shadow scales live there); and
 *    the keywords `white` and `black` in CSS contexts. Rule 1 does not see
 *    these, and a dark theme cannot reach them. A shadow or a backdrop mixes an
 *    ink token instead: `color-mix(in srgb, var(--lq-shadow-ink) 18%,
 *    transparent)`. A function whose first argument is a `var()` is
 *    token-driven and passes. `var()` fallbacks are removed first, as in rule
 *    1. The token files are not scanned.
 * 7. No Tailwind shadow class (`shadow`, `shadow-sm` … `shadow-2xl`,
 *    `shadow-inner`) in the same class contexts as rule 3. Tailwind draws those
 *    shadows in black whatever the theme, and ADR 0045 §1 says dark has no
 *    shadows. A shadow is written in the component's `<style>` block and mixes
 *    `--lq-shadow-ink`, as in rule 6. `shadow-none` passes. This rule has no
 *    allowlist entries.
 * 8. No raw corner radius (ADR 0045 §5). In CSS contexts, in Svelte
 *    `style:border-radius=` directives (and the corner and logical longhand
 *    directives) and in string literals in `<script>` blocks and `.ts`/`.js`
 *    files, every part of a `border-radius` value (the shorthand, the corner
 *    longhands and the logical ones) must be a radius token, `0`, `50%` (a
 *    circle) or a CSS-wide keyword such as `inherit`. A radius token is a
 *    `--lq-radius…` name that `practice.css` defines (read from that file, so
 *    a misspelt name fails). A `calc()` passes only if it uses defined radius
 *    tokens and bare numbers: a raw length inside it (`calc(var(--lq-radius-card)
 *    - 1px)`) makes a radius the scale does not have, so it fails; an inner
 *    corner takes the next smaller token instead. `var()` fallbacks are removed
 *    first, so the primitives' `var(--lq-radius-pill, 999px)` passes. In the
 *    same class contexts as rule 3, a Tailwind `rounded` class (any side, size
 *    or variant prefix, `rounded` alone and `rounded-full` included) must be
 *    `rounded-none` or carry a radius token: `rounded-[var(--lq-radius-input)]`.
 *    In script strings the class check runs only on class-like strings (one
 *    word, or words of class syntax at least one of which has a `-` or `:`), so
 *    prose such as "a rounded corner" passes. The token files are not scanned.
 *    The only entries are inline code chips, which the boards draw at 6px and
 *    which no radius token fits. Known misses, not chased: radii in JavaScript
 *    style objects (`{ borderRadius: '8px' }`), class names built from pieces
 *    (`'rounded-' + size`) and directives whose value is an expression
 *    (`style:border-radius={r}`).
 *
 * Code that predates the rules is listed in ALLOWED with an exact count per
 * file and rule and a reason. The list only shrinks: a count above the entry
 * is a new offender, and a count below it means the entry is stale and must be
 * lowered (or removed at zero), so the list cannot hide new work.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** `web/`, resolved from this file so the test does not depend on the cwd. */
const webRoot = resolve(here, '..', '..', '..', '..');
const roots = [join(webRoot, 'src', 'lib', 'lq-ai'), join(webRoot, 'src', 'routes', 'lq-ai')];
const scannedExtensions = new Set(['.svelte', '.css', '.ts', '.js']);

/** Where hex belongs: the token definitions. Not scanned by rule 1. */
const TOKEN_FILES = new Set([
	'src/lib/lq-ai/styles/practice.css',
	'src/lib/lq-ai/styles/typography.css'
]);
/** ADR 0043 primitives may carry fallbacks. Not scanned by rule 2. */
const FALLBACK_DIRECTORY = 'src/lib/lq-ai/components/shared/';

type Rule =
	| 'hex'
	| 'fallback'
	| 'palette-class'
	| 'dark-class'
	| 'type-class'
	| 'colour-literal'
	| 'shadow-class'
	| 'radius';

const RULE_TEXT: Record<Rule, string> = {
	hex: 'rule 1, hex colour literal in CSS',
	fallback: 'rule 2, var(--lq-…, fallback)',
	'palette-class': 'rule 3, Tailwind palette colour class',
	'dark-class': 'rule 4, dark: utility',
	'type-class': 'rule 5, retired .lq-text-* typography class',
	'colour-literal': 'rule 6, rgb()/hsl() colour or white/black keyword',
	'shadow-class': 'rule 7, Tailwind shadow class',
	radius: 'rule 8, raw corner radius or Tailwind rounded class'
};

const RULE_FIX: Record<Rule, string> = {
	hex: 'use var(--lq-…) with a token from src/lib/lq-ai/styles/practice.css',
	fallback:
		'write var(--lq-…) without a fallback; define the token in practice.css if it is missing',
	'palette-class':
		'use a class in the component <style> block that reads a --lq-* token (the lq-t-* classes are the pattern)',
	'dark-class':
		'remove it and use a --lq-* token; the dark theme redefines the tokens under data-lq-theme (ADR 0045 §2)',
	'type-class':
		'use LqText or LqTitle (components/shared/) with a size from LQ_TYPE_SCALE, per ADR 0045 §4',
	'colour-literal':
		'use a --lq-* token; for a shadow or a backdrop mix an ink token: color-mix(in srgb, var(--lq-shadow-ink) 18%, transparent)',
	'shadow-class':
		'write the shadow in the component <style> block and mix the shadow ink: color-mix(in srgb, var(--lq-shadow-ink) 10%, transparent)',
	radius:
		'use a radius token by kind of element (ADR 0045 §5): --lq-radius-pill for buttons, chips and badges, -input for inputs, menus and notices, -card for cards, panels and dialogs, -list for tables and lists, -tile for small tiles; in markup rounded-[var(--lq-radius-…)]'
};

interface Allowed {
	/** Path relative to `web/`, with forward slashes. */
	file: string;
	rule: Rule;
	/** Exact number of hits today. Lower it when you remove one. */
	count: number;
	why: string;
}

// The colour rules have had no entries since the Word add-in's sign-in dialog began loading
// the token file. The radius entries are inline code chips: a one-line monospace mark that
// the boards draw at 6px (S23, S25, S27). No radius token fits it (10px would round an 18px
// line into a lozenge), so these keep their small corner until a chip radius is decided.
const INLINE_CODE_CHIP =
	'inline code chip; the boards draw it at 6px and no radius token fits (ADR 0045 §5)';
const ALLOWED: readonly Allowed[] = [
	{
		file: 'src/lib/lq-ai/components/CronInput.svelte',
		rule: 'radius',
		count: 1,
		why: INLINE_CODE_CHIP
	},
	{
		file: 'src/lib/lq-ai/components/DevForkCallout.svelte',
		rule: 'radius',
		count: 1,
		why: INLINE_CODE_CHIP
	},
	{
		file: 'src/lib/lq-ai/components/SkillSourceView.svelte',
		rule: 'radius',
		count: 1,
		why: INLINE_CODE_CHIP
	},
	{
		file: 'src/lib/lq-ai/components/ToolGatePrompt.svelte',
		rule: 'radius',
		count: 1,
		why: 'the tool name, an inline code chip; the boards draw it at 6px and no radius token fits'
	},
	{
		file: 'src/routes/lq-ai/autonomous/proposals/+page.svelte',
		rule: 'radius',
		count: 1,
		why: INLINE_CODE_CHIP
	},
	{
		file: 'src/routes/lq-ai/autonomous/schedules/+page.svelte',
		rule: 'radius',
		count: 1,
		why: INLINE_CODE_CHIP
	},
	{
		file: 'src/routes/lq-ai/playbook-executions/[id]/+page.svelte',
		rule: 'radius',
		count: 1,
		why: 'the chunk id, an inline code chip; the boards draw it at 6px and no radius token fits'
	}
];

interface Hit {
	rule: Rule;
	/** 1-based line number in the file. */
	line: number;
	text: string;
}

// The palette regex is the S1-1a inventory's TW_COLOR, unchanged.
const paletteClass =
	/(?<![\w-])(?:bg|text|border|ring|from|to|via|fill|stroke|outline|decoration|divide|placeholder|accent|caret|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-\d{2,3})?(?:\/\d{1,3})?(?![\w-])/g;
const darkClass = /(?<![\w-])dark:(?:[\w-]+:)*[\w-]+(?:\/\d+)?/g;
// `shadow` alone or with a size. `shadow-none` and names that merely contain the word pass.
const shadowClass = /(?<![\w-])shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner))?(?![\w-])/g;
// A `rounded` class with any variant prefix, side and size. `rounded-none` and a class that
// carries a radius token pass (see roundedPasses); names that merely contain the word pass.
const roundedClass =
	/(?<![\w-])(?:[\w-]+:)*rounded(?:-(?:t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee))?(?:-(?:none|xs|sm|md|lg|xl|2xl|3xl|4xl|full|\[[^\]\s]*\]|\([^)\s]*\)))?(?![\w-])/g;
// The radius tokens practice.css defines, read from the file so a misspelt name fails.
const RADIUS_TOKENS = new Set(
	[
		...readFileSync(join(webRoot, 'src/lib/lq-ai/styles/practice.css'), 'utf8').matchAll(
			/(--lq-radius(?:-[\w-]+)?)\s*:/g
		)
	].map((m) => m[1])
);
const isRadiusToken = (name: string) => RADIUS_TOKENS.has(name);
function roundedPasses(cls: string): boolean {
	if (/-none$/.test(cls)) return true;
	const m = cls.match(/-(?:\[var\((--[\w-]+)\)\]|\((--[\w-]+)\))$/);
	return !!m && isRadiusToken(m[1] ?? m[2]);
}
// `border-radius` and its corner and logical longhands, up to the end of the declaration.
const RADIUS_PROPERTY = 'border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius';
const radiusDeclaration = new RegExp(`(?<![\\w-])${RADIUS_PROPERTY}\\s*:\\s*([^;}"'\`]+)`, 'g');
// A Svelte style directive for a radius property; its value is checked like a declaration's.
const radiusDirective = new RegExp(`(?<![\\w:-])style:${RADIUS_PROPERTY}(?:\\|important)?\\s*=\\s*`, 'g');
/** True when one part of a radius value needs no token or is a defined radius token. */
function radiusPartPasses(part: string): boolean {
	if (/^(?:0(?:px)?|50%|inherit|initial|unset|revert|revert-layer)$/.test(part)) return true;
	const single = part.match(/^var\(\s*(--[\w-]+)\s*\)$/);
	if (single) return isRadiusToken(single[1]);
	if (/^calc\(/.test(part)) {
		const names = [...part.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map((m) => m[1]);
		// Bare numbers and operators only once the tokens are taken out: no raw length.
		const rest = part.slice(5, -1).replace(/var\(\s*--[\w-]+\s*\)/g, '');
		return names.length > 0 && names.every(isRadiusToken) && /^[\s\d.+\-*/()]*$/.test(rest);
	}
	return false;
}
/** A script string that reads as a list of classes, not prose (see rule 8). */
function classLike(text: string): boolean {
	// A template literal's `${…}` parts are other classes chosen at run time.
	const words = text
		.replace(/\$\{[^}]*\}/g, ' ')
		.trim()
		.split(/\s+/)
		.filter(Boolean);
	if (!words.every((w) => /^!?[\w-][\w\-:/.[\]()%#,!]*$/.test(w))) return false;
	return words.length === 1 || words.some((w) => /[-:]/.test(w));
}

/** Splits a CSS value into its parts at top-level spaces and slashes. */
function valueParts(value: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = '';
	for (const c of value.replace(/\s*!important\s*$/, '')) {
		if (c === '(') depth++;
		if (c === ')') depth--;
		if (depth === 0 && (/\s/.test(c) || c === '/')) {
			if (current) parts.push(current);
			current = '';
		} else {
			current += c;
		}
	}
	if (current) parts.push(current);
	return parts;
}
const hexColour = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const lqFallback = /var\(\s*--lq-[\w-]+\s*,/g;
// The lookbehind keeps the --lq-text-* colour tokens out; lq-text-mono and
// lq-text-truncate (emitted by LqText) are not in the list.
const retiredTypeClass =
	/(?<![\w-])lq-text-(?:label|caption|body-sm|body|panel-h|page-h|welcome|section-h|h4)(?![\w-])/g;
const anyFallback = /var\(\s*--[\w-]+\s*,/g;
// A colour function with literal channels. `rgb(var(--x) / 0.5)` is token-driven and passes.
const colourFunction = /(?<![\w-])(?:rgba?|hsla?)\(\s*(?!var\()/gi;
// `white-space`, `.white-label` and `--lq-black` are not the keyword.
const colourKeyword = /(?<![\w.#-])(?:white|black)(?![\w-])/gi;

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) {
			if (name !== '__tests__') walk(full, out);
		} else if (scannedExtensions.has(extensionOf(name))) {
			out.push(full);
		}
	}
	return out;
}

function extensionOf(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot === -1 ? '' : name.slice(dot);
}

function toPosix(path: string): string {
	return path.split(sep).join('/');
}

/** Replaces `src[start, end)` with spaces, keeping newlines so offsets and lines stay true. */
function blank(src: string, start: number, end: number): string {
	return src.slice(0, start) + src.slice(start, end).replace(/[^\n]/g, ' ') + src.slice(end);
}

interface Span {
	start: number;
	end: number;
}

/** Blanks CSS `/* *\/` comments, leaving quoted strings alone. */
function stripCssComments(src: string): string {
	let out = src;
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (c === '"' || c === "'") {
			i = endOfQuoted(src, i);
		} else if (c === '/' && src[i + 1] === '*') {
			const close = src.indexOf('*/', i + 2);
			const end = close === -1 ? src.length : close + 2;
			out = blank(out, i, end);
			i = end;
		} else {
			i++;
		}
	}
	return out;
}

/** Index just past the closing quote of the string that opens at `start`. */
function endOfQuoted(src: string, start: number): number {
	const quote = src[start];
	let i = start + 1;
	while (i < src.length && src[i] !== quote && src[i] !== '\n') {
		i += src[i] === '\\' ? 2 : 1;
	}
	return Math.min(i + 1, src.length);
}

/** Characters after which a `/` starts a regular expression rather than a division. */
const regexAllowedAfter = new Set([
	'',
	'(',
	',',
	'=',
	':',
	'[',
	'!',
	'&',
	'|',
	'?',
	'{',
	'}',
	';',
	'+',
	'-',
	'*',
	'%',
	'<',
	'>',
	'~',
	'^'
]);

/**
 * Tokenises JavaScript or TypeScript just enough to tell strings, comments and
 * regular expressions apart. Returns the source with comments blanked and the
 * spans of the string literals (a template literal is one opaque span).
 */
function scanScript(src: string): { code: string; strings: Span[] } {
	let code = src;
	const strings: Span[] = [];
	let lastSignificant = '';
	let lastWord = '';
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		const next = src[i + 1];
		if (c === '/' && next === '/') {
			const newline = src.indexOf('\n', i);
			const end = newline === -1 ? src.length : newline;
			code = blank(code, i, end);
			i = end;
		} else if (c === '/' && next === '*') {
			const close = src.indexOf('*/', i + 2);
			const end = close === -1 ? src.length : close + 2;
			code = blank(code, i, end);
			i = end;
		} else if (c === '"' || c === "'") {
			const end = endOfQuoted(src, i);
			strings.push({ start: i, end });
			i = end;
			lastSignificant = c;
		} else if (c === '`') {
			const end = endOfTemplate(src, i);
			strings.push({ start: i, end });
			i = end;
			lastSignificant = c;
		} else if (
			c === '/' &&
			(regexAllowedAfter.has(lastSignificant) || ['return', 'typeof', 'case'].includes(lastWord))
		) {
			i = endOfRegex(src, i);
			lastSignificant = '/';
		} else {
			if (/\s/.test(c)) {
				i++;
				continue;
			}
			if (/[\w$]/.test(c)) {
				let j = i;
				while (j < src.length && /[\w$]/.test(src[j])) j++;
				lastWord = src.slice(i, j);
				lastSignificant = 'a';
				i = j;
				continue;
			}
			lastWord = '';
			lastSignificant = c;
			i++;
		}
	}
	return { code, strings };
}

/** Index just past the closing backtick of the template literal at `start`, `${}` included. */
function endOfTemplate(src: string, start: number): number {
	let i = start + 1;
	while (i < src.length) {
		const c = src[i];
		if (c === '\\') {
			i += 2;
		} else if (c === '`') {
			return i + 1;
		} else if (c === '$' && src[i + 1] === '{') {
			let depth = 1;
			i += 2;
			while (i < src.length && depth > 0) {
				const d = src[i];
				if (d === '"' || d === "'") {
					i = endOfQuoted(src, i);
				} else if (d === '`') {
					i = endOfTemplate(src, i);
				} else {
					if (d === '{') depth++;
					if (d === '}') depth--;
					i++;
				}
			}
		} else {
			i++;
		}
	}
	return src.length;
}

/** Index just past a regular-expression literal that opens at `start`. */
function endOfRegex(src: string, start: number): number {
	let i = start + 1;
	let inClass = false;
	while (i < src.length && src[i] !== '\n') {
		const c = src[i];
		if (c === '\\') {
			i += 2;
			continue;
		}
		if (c === '[') inClass = true;
		else if (c === ']') inClass = false;
		else if (c === '/' && !inClass) {
			i++;
			while (i < src.length && /[a-z]/i.test(src[i])) i++;
			return i;
		}
		i++;
	}
	return i;
}

/**
 * Reads an attribute value starting at `start` (a quote or `{`): quoted values
 * may contain `{…}` expressions, brace values are balanced. Returns the span of
 * the value including its delimiters.
 */
function readAttributeValue(src: string, start: number): Span | null {
	const open = src[start];
	if (open === '"' || open === "'") {
		let depth = 0;
		let i = start + 1;
		while (i < src.length) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth--;
			else if (c === open && depth <= 0) return { start, end: i + 1 };
			i++;
		}
		return null;
	}
	if (open === '{') {
		let depth = 0;
		let i = start;
		while (i < src.length) {
			const c = src[i];
			if (c === '"' || c === "'") {
				i = endOfQuoted(src, i);
				continue;
			}
			if (c === '`') {
				i = endOfTemplate(src, i);
				continue;
			}
			if (c === '{') depth++;
			if (c === '}') {
				depth--;
				if (depth === 0) return { start, end: i + 1 };
			}
			i++;
		}
	}
	return null;
}

/** Spans of the attribute values that follow each match of `pattern` (which ends at the `=`). */
function attributeValues(markup: string, pattern: RegExp): Span[] {
	const spans: Span[] = [];
	for (const match of markup.matchAll(pattern)) {
		const valueStart = (match.index ?? 0) + match[0].length;
		const span = readAttributeValue(markup, valueStart);
		if (span) spans.push(span);
	}
	return spans;
}

/** The comment-free source and the spans that form each rule's context. */
interface Contexts {
	/** Whole file with comments blanked. Rule 2 runs on this. */
	code: string;
	/** CSS contexts. Rule 1 runs on these. */
	css: Span[];
	/** Class contexts. Rules 3 and 4 run on these. */
	classes: Span[];
	/** Start offsets of the class contexts that are script string literals. */
	stringStarts: Set<number>;
	/** Values of `style:border-radius=` directives (and the longhand ones). Rule 8 reads these. */
	radiusDirectives: Span[];
}

const scriptBlock = /(<script\b[^>]*>)([\s\S]*?)<\/script>/g;
const styleBlock = /(<style\b[^>]*>)([\s\S]*?)<\/style>/g;

function contextsOf(file: string, src: string): Contexts {
	if (file.endsWith('.css')) {
		const code = stripCssComments(src);
		return {
			code,
			css: [{ start: 0, end: code.length }],
			classes: [],
			stringStarts: new Set(),
			radiusDirectives: []
		};
	}
	if (file.endsWith('.ts') || file.endsWith('.js')) {
		const { code, strings } = scanScript(src);
		return {
			code,
			css: [],
			classes: strings,
			stringStarts: new Set(strings.map((s) => s.start)),
			radiusDirectives: []
		};
	}
	// .svelte: script blocks, then style blocks, then the markup that is left.
	let code = src;
	let markup = src;
	const css: Span[] = [];
	const classes: Span[] = [];
	const stringStarts = new Set<number>();
	for (const match of src.matchAll(scriptBlock)) {
		const start = (match.index ?? 0) + match[1].length;
		const end = start + match[2].length;
		const scanned = scanScript(src.slice(start, end));
		code = code.slice(0, start) + scanned.code + code.slice(end);
		for (const s of scanned.strings) {
			classes.push({ start: start + s.start, end: start + s.end });
			stringStarts.add(start + s.start);
		}
		markup = blank(markup, match.index ?? 0, (match.index ?? 0) + match[0].length);
	}
	for (const match of markup.matchAll(styleBlock)) {
		const start = (match.index ?? 0) + match[1].length;
		const end = start + match[2].length;
		code = code.slice(0, start) + stripCssComments(src.slice(start, end)) + code.slice(end);
		css.push({ start, end });
		markup = blank(markup, match.index ?? 0, (match.index ?? 0) + match[0].length);
	}
	for (const match of markup.matchAll(/<!--[\s\S]*?-->/g)) {
		const start = match.index ?? 0;
		code = blank(code, start, start + match[0].length);
		markup = blank(markup, start, start + match[0].length);
	}
	css.push(...attributeValues(markup, /(?<![\w:-])style\s*=\s*/g));
	css.push(...attributeValues(markup, /(?<![\w:-])style:[\w-]+(?:\|important)?\s*=\s*/g));
	classes.push(...attributeValues(markup, /(?<![\w:-])class\s*=\s*/g));
	for (const match of markup.matchAll(/(?<![\w:-])class:([\w\-/:.]+)/g)) {
		const start = (match.index ?? 0) + 'class:'.length;
		classes.push({ start, end: start + match[1].length });
	}
	const radiusDirectives = attributeValues(markup, radiusDirective);
	return { code, css, classes, stringStarts, radiusDirectives };
}

/** Blanks the fallback of every `var(--x, fallback)`, from the comma to before the close paren. */
function withoutFallbacks(css: string): string {
	let out = css;
	for (const match of css.matchAll(anyFallback)) {
		const comma = (match.index ?? 0) + match[0].length - 1;
		let depth = 1;
		let i = comma + 1;
		while (i < css.length && depth > 0) {
			if (css[i] === '(') depth++;
			if (css[i] === ')') depth--;
			if (depth > 0) i++;
		}
		out = blank(out, comma, i);
	}
	return out;
}

function lineAt(src: string, index: number): number {
	let line = 1;
	for (let i = 0; i < index; i++) if (src[i] === '\n') line++;
	return line;
}

function hitsIn(file: string, src: string): Hit[] {
	const { code, css, classes, stringStarts, radiusDirectives } = contextsOf(file, src);
	const hits: Hit[] = [];
	const add = (rule: Rule, text: string, index: number) =>
		hits.push({ rule, text, line: lineAt(src, index) });

	if (!TOKEN_FILES.has(file)) {
		for (const span of css) {
			const text = withoutFallbacks(code.slice(span.start, span.end));
			for (const m of text.matchAll(hexColour)) add('hex', m[0], span.start + (m.index ?? 0));
			for (const m of text.matchAll(colourFunction))
				add('colour-literal', m[0], span.start + (m.index ?? 0));
			for (const m of text.matchAll(colourKeyword))
				add('colour-literal', m[0], span.start + (m.index ?? 0));
		}
		// Script strings: shadow scales and inline style strings are built there.
		for (const span of classes) {
			const text = withoutFallbacks(code.slice(span.start, span.end));
			for (const m of text.matchAll(colourFunction))
				add('colour-literal', m[0], span.start + (m.index ?? 0));
		}
		// Rule 8 reads CSS contexts and script strings (inline style strings are built there).
		for (const span of [...css, ...classes]) {
			const text = withoutFallbacks(code.slice(span.start, span.end));
			for (const m of text.matchAll(radiusDeclaration)) {
				if (!valueParts(m[1].trim()).every(radiusPartPasses))
					add('radius', m[0].trim(), span.start + (m.index ?? 0));
			}
		}
		// A directive's value is the radius itself: "8px", '8px' or {'8px'}. An expression
		// such as {r} is not read (a known miss).
		for (const span of radiusDirectives) {
			const raw = withoutFallbacks(code.slice(span.start, span.end));
			const value = raw.replace(/^\{\s*(['"`])([\s\S]*)\1\s*\}$/, '$2').replace(/^(['"])([\s\S]*)\1$/, '$2');
			if (/^\{/.test(value)) continue;
			if (!valueParts(value.trim()).every(radiusPartPasses))
				add('radius', `style:…-radius=${raw.trim()}`, span.start);
		}
	}
	if (!file.startsWith(FALLBACK_DIRECTORY)) {
		for (const m of code.matchAll(lqFallback)) add('fallback', m[0], m.index ?? 0);
	}
	for (const m of code.matchAll(retiredTypeClass)) add('type-class', m[0], m.index ?? 0);
	for (const span of classes) {
		const text = code.slice(span.start, span.end);
		for (const m of text.matchAll(paletteClass))
			add('palette-class', m[0], span.start + (m.index ?? 0));
		for (const m of text.matchAll(darkClass)) add('dark-class', m[0], span.start + (m.index ?? 0));
		for (const m of text.matchAll(shadowClass))
			add('shadow-class', m[0], span.start + (m.index ?? 0));
		// In a script string, only a class-like string is read for rounded classes (rule 8).
		if (stringStarts.has(span.start) && !classLike(text.slice(1, -1))) continue;
		for (const m of text.matchAll(roundedClass))
			if (!roundedPasses(m[0])) add('radius', m[0], span.start + (m.index ?? 0));
	}
	return hits;
}

interface Tally {
	file: string;
	rule: Rule;
	count: number;
	sites: string[];
}

describe('LQ.AI code uses --lq-* tokens, not hard-coded colours', () => {
	const files = roots.flatMap((root) => walk(root));
	let cssContexts = 0;
	const tallies = new Map<string, Tally>();
	for (const path of files) {
		const file = toPosix(relative(webRoot, path));
		const src = readFileSync(path, 'utf8');
		cssContexts += contextsOf(file, src).css.length;
		for (const hit of hitsIn(file, src)) {
			const key = `${file}\u0000${hit.rule}`;
			const tally = tallies.get(key) ?? { file, rule: hit.rule, count: 0, sites: [] };
			tally.count++;
			tally.sites.push(`line ${hit.line}: ${hit.text}`);
			tallies.set(key, tally);
		}
	}
	const allowedCount = (file: string, rule: Rule) =>
		ALLOWED.find((a) => a.file === file && a.rule === rule)?.count ?? 0;

	it('scans the LQ.AI source tree', () => {
		expect(files.length).toBeGreaterThan(100);
		expect(cssContexts).toBeGreaterThan(1);
	});

	for (const rule of Object.keys(RULE_TEXT) as Rule[]) {
		it(`adds no new hit for ${RULE_TEXT[rule]}`, () => {
			const offenders = [...tallies.values()]
				.filter((t) => t.rule === rule && t.count > allowedCount(t.file, t.rule))
				.map((t) => ({ ...t, allowed: allowedCount(t.file, t.rule) }));
			expect(
				offenders,
				`new hard-coded value (${RULE_TEXT[rule]}); ${RULE_FIX[rule]}. The rules are in the header of token-guard.test.ts`
			).toEqual([]);
		});
	}

	it('allows no retired typography class anywhere', () => {
		expect(ALLOWED.filter((a) => a.rule === 'type-class')).toEqual([]);
		// Custom properties (even one named like a retired class) and LqText's own classes pass.
		expect(
			'--lq-text-secondary --lq-text-label lq-text-mono lq-text-truncate'.match(retiredTypeClass)
		).toBeNull();
		expect('class="lq-text-body mt-1"'.match(retiredTypeClass)).toEqual(['lq-text-body']);
		// The rule runs on markup, CSS and strings, and not on comments.
		const sample =
			'<p class="lq-text-caption">a</p>\n<!-- lq-text-body -->\n<style>\n.x .lq-text-label { margin: 0; }\n</style>';
		expect(hitsIn('sample.svelte', sample).filter((h) => h.rule === 'type-class')).toEqual([
			{ rule: 'type-class', text: 'lq-text-caption', line: 1 },
			{ rule: 'type-class', text: 'lq-text-label', line: 4 }
		]);
	});

	it('catches colour functions and keywords, and lets token-driven ones pass', () => {
		expect(ALLOWED.filter((a) => a.rule === 'colour-literal')).toEqual([]);
		const hits = (file: string, src: string) =>
			hitsIn(file, src)
				.filter((h) => h.rule === 'colour-literal')
				.map((h) => `${h.line}: ${h.text}`);
		// Every spelling of a literal colour function, and both keywords, in a style block.
		expect(
			hits(
				'sample.svelte',
				[
					'<style>',
					'.a { box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1); }',
					'.b { background: rgb(15 23 42 / 0.55); }',
					'.c { border-color: rgba(0,0,0,.2); }',
					'.d { color: hsl(0 0% 100%); background: HSLA(0, 0%, 0%, 0.5); }',
					'.e { color: white; background: black; }',
					'.f { background: color-mix(in srgb, var(--lq-accent) 82%, white); }',
					'</style>'
				].join('\n')
			)
		).toEqual([
			'2: rgba(',
			'3: rgb(',
			'4: rgba(',
			'5: hsl(',
			'5: HSLA(',
			'6: white',
			'6: black',
			'7: white'
		]);
		// Token-driven colours, fallbacks, comments and look-alike words pass.
		expect(
			hits(
				'sample.svelte',
				[
					'<!-- rgba(0, 0, 0, 0.1) and white in a comment -->',
					'<p class="white-label">black box</p>',
					'<style>',
					'/* was rgba(0, 0, 0, 0.35) */',
					'.a { white-space: nowrap; color: var(--lq-on-accent, white); }',
					'.b { box-shadow: 0 1px 2px color-mix(in srgb, var(--lq-shadow-ink) 10%, transparent); }',
					'.c { background: rgb(var(--lq-accent-rgb) / 0.1); }',
					'.white-label, #black { color: var(--lq-text); }',
					'</style>'
				].join('\n')
			)
		).toEqual([]);
		// An inline style attribute is a CSS context.
		expect(hits('sample.svelte', '<div style="background: rgba(0, 0, 0, 0.4)">x</div>')).toEqual([
			'1: rgba('
		]);
		// Script strings: functions are caught; keywords are not (prose uses the words).
		expect(
			hits(
				'sample.ts',
				"export const shadow = '0 1px 2px rgba(0, 0, 0, 0.05)';\nexport const label = 'white glove';\n// rgb(0 0 0)\n"
			)
		).toEqual(['1: rgba(']);
		// The token files are where literal colours belong.
		expect(
			hits(
				'src/lib/lq-ai/styles/practice.css',
				':root { --lq-surface-hover: rgba(0, 0, 0, 0.04); }'
			)
		).toEqual([]);
	});

	it('catches Tailwind shadow classes and lets other names pass', () => {
		const rules = (file: string, src: string) =>
			hitsIn(file, src)
				.filter((hit) => hit.rule === 'shadow-class')
				.map((hit) => hit.text);
		expect(ALLOWED.filter((a) => a.rule === 'shadow-class')).toEqual([]);
		expect(
			rules(
				'src/lib/lq-ai/components/X.svelte',
				'<div class="rounded shadow"></div><p class="p-2 shadow-xl border"></p><i class:shadow-lg={on}></i>'
			)
		).toEqual(['shadow', 'shadow-xl', 'shadow-lg']);
		expect(
			rules(
				'src/lib/lq-ai/components/X.svelte',
				'<div class="shadow-none skill-shadow-badge box-shadow-x" data-testid="shadow-row"></div>' +
					'<style>.a { box-shadow: 0 1px 2px color-mix(in srgb, var(--lq-shadow-ink) 5%, transparent); }</style>'
			)
		).toEqual([]);
	});

	it('checks every line of a radius declaration and stops at the next property', () => {
		const source = `<style>
			.mixed { border-radius: var(--lq-radius-card)
				4px; }
			.tokens { border-radius: var(--lq-radius-card)
				var(--lq-radius-input); padding: 4px; }
		</style>`;
		const hits = hitsIn('src/lib/lq-ai/components/X.svelte', source)
			.filter((hit) => hit.rule === 'radius');
		expect(hits).toHaveLength(1);
		expect(hits[0].line).toBe(2);
		expect(hits[0].text).toContain('4px');
	});

	it('catches raw radii and rounded classes, and lets tokens and circles pass', () => {
		const radii = (file: string, src: string) =>
			hitsIn(file, src)
				.filter((hit) => hit.rule === 'radius')
				.map((hit) => `${hit.line}: ${hit.text}`)
				.sort();
		// Every allowlist entry is an inline code chip, and none is in the primitives.
		expect(ALLOWED.filter((a) => a.rule === 'radius').map((a) => a.count)).toEqual(
			Array(7).fill(1)
		);
		expect(
			radii(
				'src/lib/lq-ai/components/X.svelte',
				[
					'<div class="rounded p-2"></div><p class="md:rounded-lg rounded-t-md"></p>',
					'<i class:rounded-full={on}></i><b class="rounded-[6px]"></b>',
					'<span style="border-radius: 8px"></span>',
					'<script>const s = "border-radius: 4px"; const c = "rounded-md";</script>',
					'<style>',
					'.a { border-radius: 0.5rem; }',
					'.b { border-top-left-radius: 6px !important; }',
					'.c { border-radius: var(--lq-radius-card) 4px; }',
					'.d { border-start-end-radius: var(--other); }',
					'</style>'
				].join('\n')
			)
		).toEqual(
			[
				'1: rounded',
				'1: md:rounded-lg',
				'1: rounded-t-md',
				'2: rounded-full',
				'2: rounded-[6px]',
				'3: border-radius: 8px',
				'4: border-radius: 4px',
				'4: rounded-md',
				'6: border-radius: 0.5rem',
				'7: border-top-left-radius: 6px !important',
				'8: border-radius: var(--lq-radius-card) 4px',
				'9: border-start-end-radius: var(--other)'
			].sort()
		);
		// Tokens (with or without a fallback), calc over a token, circles, zero, keywords,
		// rounded-none, comments and look-alike names pass.
		expect(
			radii(
				'src/lib/lq-ai/components/X.svelte',
				[
					'<!-- border-radius: 6px -->',
					'<div class="rounded-none rounded-[var(--lq-radius-input)] hover:rounded-(--lq-radius-pill)"></div>',
					'<div class="lq-rounded-box not-rounded" data-testid="rounded"></div>',
					'<style>',
					'/* was border-radius: 8px */',
					'.a { border-radius: var(--lq-radius-pill, 999px); }',
					'.b { border-radius: 0 var(--lq-radius) var(--lq-radius) 0; }',
					'.c { border-radius: 50%; border-top-right-radius: inherit; }',
					'.d { border-radius: calc(var(--lq-radius-card) / 2); }',
					'.e { border-radius: var(--lq-radius-lg) / var(--lq-radius-sm); }',
					'</style>'
				].join('\n')
			)
		).toEqual([]);
	});

	it('reads radius directives, knows the real token names and refuses raw lengths in calc', () => {
		const radii = (src: string) =>
			hitsIn('src/lib/lq-ai/components/X.svelte', src)
				.filter((hit) => hit.rule === 'radius')
				.map((hit) => `${hit.line}: ${hit.text}`);
		// Svelte style directives, quoted or as a string expression, shorthand or longhand.
		expect(
			radii(
				[
					'<div style:border-radius="8px"></div>',
					"<div style:border-top-left-radius={'6px'}></div>",
					'<div style:border-radius|important="var(--lq-radius-crad)"></div>',
					'<div style:border-radius="var(--lq-radius-card)" style:border-radius={r}></div>'
				].join('\n')
			)
		).toEqual([
			'1: style:…-radius="8px"',
			"2: style:…-radius={'6px'}",
			'3: style:…-radius="var(--lq-radius-crad)"'
		]);
		// Only names practice.css defines count as tokens, in CSS and in classes.
		expect(RADIUS_TOKENS.has('--lq-radius-card')).toBe(true);
		expect(RADIUS_TOKENS.has('--lq-radius')).toBe(true);
		expect(
			radii(
				[
					'<b class="rounded-[var(--lq-radius-crad)]"></b><i class="rounded-(--lq-radius-pil)"></i>',
					'<style>',
					'.a { border-radius: var(--lq-radius-cards); }',
					'.b { border-radius: calc(var(--lq-radius-card) - 1px); }',
					'.c { border-radius: calc(var(--lq-radius-nope) / 2); }',
					'</style>'
				].join('\n')
			).sort()
		).toEqual(
			[
				'1: rounded-[var(--lq-radius-crad)]',
				'1: rounded-(--lq-radius-pil)',
				'3: border-radius: var(--lq-radius-cards)',
				'4: border-radius: calc(var(--lq-radius-card) - 1px)',
				'5: border-radius: calc(var(--lq-radius-nope) / 2)'
			].sort()
		);
	});

	it('reads script strings for rounded classes only when they look like classes', () => {
		const radii = (src: string) =>
			hitsIn('src/lib/lq-ai/components/x.ts', src)
				.filter((hit) => hit.rule === 'radius')
				.map((hit) => hit.text);
		expect(
			radii(
				[
					"export const a = 'The card has a rounded corner.';",
					"export const b = 'rounded corners look softer';",
					"export const c = 'rounded';",
					"export const d = 'px-2 rounded text-sm';",
					"export const e = `rounded-md ${x}`;"
				].join('\n')
			)
		).toEqual(['rounded', 'rounded', 'rounded-md']);
		// The token files define the radii.
		expect(
			hitsIn('src/lib/lq-ai/styles/practice.css', '.x { border-radius: 10px; }').filter(
				(hit) => hit.rule === 'radius'
			)
		).toEqual([]);
	});

	it('allows no dark: utility or palette class anywhere', () => {
		expect(ALLOWED.filter((a) => a.rule === 'dark-class' || a.rule === 'palette-class')).toEqual(
			[]
		);
	});

	it('keeps the allowlist exact', () => {
		const stale = ALLOWED.filter(
			(a) => (tallies.get(`${a.file}\u0000${a.rule}`)?.count ?? 0) < a.count
		).map((a) => ({ ...a, found: tallies.get(`${a.file}\u0000${a.rule}`)?.count ?? 0 }));
		expect(
			stale,
			'ALLOWED entry counts more hits than the file has; lower the count to the number found (remove the entry at zero)'
		).toEqual([]);
	});
});
