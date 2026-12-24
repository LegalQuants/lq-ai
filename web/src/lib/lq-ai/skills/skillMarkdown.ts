/**
 * The one way a skill's SKILL.md body becomes HTML (D-01, #288).
 *
 * Skill bodies are authored content (team-scope skills and, for built-ins,
 * the `skills/community` git submodule), and `marked` passes raw HTML
 * through, so the output MUST be DOMPurify-sanitised before it reaches
 * `{@html}`. Both the source view and the Instructions tab (P2.4b, #10)
 * render through this function, so the rules cannot drift between them.
 *
 * Beyond DOMPurify's defaults, a skill's instructions are a document: they
 * may not restyle or overlay the app, embed other pages or collect input.
 * So style sheets and inline styles, forms and their controls, frames,
 * embedded objects and document-level elements are removed. Text, headings,
 * lists, tables, code, links, images and details/summary still render.
 */
import { marked } from 'marked';
import DOMPurify from 'dompurify';

/** Elements a skill's instructions may not contain (on top of DOMPurify's defaults). */
export const SKILL_MARKDOWN_FORBID_TAGS = [
	'style',
	'link',
	'meta',
	'base',
	'form',
	'input',
	'button',
	'textarea',
	'select',
	'option',
	'iframe',
	'frame',
	'frameset',
	'object',
	'embed',
	'dialog'
] as const;

/** Attributes a skill's instructions may not carry (on top of DOMPurify's defaults). */
export const SKILL_MARKDOWN_FORBID_ATTR = ['style', 'formaction', 'form'] as const;

export const SKILL_MARKDOWN_PURIFY_CONFIG = {
	FORBID_TAGS: [...SKILL_MARKDOWN_FORBID_TAGS],
	FORBID_ATTR: [...SKILL_MARKDOWN_FORBID_ATTR]
};

/**
 * The SKILL.md body as the Instructions document (#10), under the page's
 * own title. A leading "# <title>" line that repeats the skill's title is
 * dropped, and every heading moves down one level (h1 to h2 … h5 to h6),
 * so the page keeps one h1: the header's.
 */
export function stripLeadingTitle(md: string | null | undefined, title: string): string {
	const text = md ?? '';
	const match = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(\r?\n|$)/.exec(text);
	if (!match) return text;
	return match[1].trim().toLowerCase() === title.trim().toLowerCase()
		? text.slice(match[0].length)
		: text;
}

export function demoteHeadings(html: string): string {
	return html.replace(/<(\/?)h([1-5])(?=[\s>])/gi, (_m, slash: string, level: string) => {
		return `<${slash}h${Number(level) + 1}`;
	});
}

export function renderSkillInstructions(md: string | null | undefined, title: string): string {
	return demoteHeadings(renderSkillMarkdown(stripLeadingTitle(md, title)));
}

export function renderSkillMarkdown(md: string | null | undefined): string {
	return DOMPurify.sanitize(
		marked(md ?? '', { breaks: true }) as string,
		SKILL_MARKDOWN_PURIFY_CONFIG
	) as string;
}
