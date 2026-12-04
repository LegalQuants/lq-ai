/**
 * The one way a skill's SKILL.md body becomes HTML (D-01, #288).
 *
 * Skill bodies are authored content (team-scope skills and, for built-ins,
 * the `skills/community` git submodule), and `marked` passes raw HTML
 * through, so the output MUST be DOMPurify-sanitised before it reaches
 * `{@html}`, or a crafted body runs script in the viewer's session (stored
 * XSS). Both the source view and the Instructions tab (P2.4b, #10) render
 * through this function, so the sanitising cannot drift between them.
 */
import { marked } from 'marked';
import DOMPurify from 'dompurify';

export function renderSkillMarkdown(md: string | null | undefined): string {
	return DOMPurify.sanitize(marked(md ?? '', { breaks: true }) as string);
}
