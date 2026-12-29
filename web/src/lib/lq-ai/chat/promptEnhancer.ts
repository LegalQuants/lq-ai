/**
 * The prompt enhancer's rules, kept out of the components so tests can import them.
 */
import { recordOutcome } from '../api/enhancePrompt';
import type { EnhancePromptOutcomeUpdate } from '../types';

/**
 * §7.1 — long-prompt framing: at >500 word-tokens the + menu's entry reads
 * "Refine prompt" (tighten/restructure a long prompt) instead of "Enhance
 * prompt" (expand a short one). Word-count is a coarse proxy for token-count;
 * sufficient for the label since the underlying API call is identical.
 */
const REFINE_WORD_THRESHOLD = 500;

export function isLongPrompt(text: string): boolean {
	const words = text.trim() ? text.trim().split(/\s+/).length : 0;
	return words > REFINE_WORD_THRESHOLD;
}

export type EnhanceAction = 'use' | 'edit' | 'keep' | 'dismiss';

const OUTCOMES: Record<EnhanceAction, EnhancePromptOutcomeUpdate> = {
	use: { used: true, edited_before_use: false },
	edit: { used: true, edited_before_use: true },
	keep: { used: false },
	dismiss: { used: false }
};

/** Tell the server what the person did with the enhanced prompt. */
export function recordEnhanceAction(interactionId: string, action: EnhanceAction): Promise<void> {
	return recordOutcome(interactionId, OUTCOMES[action]);
}

/**
 * §7.1 — the first-time tip in the enhancer's panel. Dismissing it is
 * remembered in localStorage so later enhancements don't show it again.
 */
const JIT_SEEN_KEY = 'lq_ai_jit_enhance_seen';

export function readJitSeen(): boolean {
	try {
		return localStorage.getItem(JIT_SEEN_KEY) === 'true';
	} catch {
		return false;
	}
}

export function markJitSeen(): void {
	try {
		localStorage.setItem(JIT_SEEN_KEY, 'true');
	} catch {
		// Storage is blocked: the tip shows again next time.
	}
}
