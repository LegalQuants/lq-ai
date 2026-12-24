/**
 * The matter page's message box (board #07): a chat started in this matter, through the same
 * mechanism as Home's (`chat/boxStart.ts`). One start at a time per matter; an archived matter or
 * one not yet loaded has nothing to start in. What it creates is unchanged: a chat in the matter.
 */
import { getCurrentUser } from '../auth/store';
import type { Chat, Project } from '../types';
import { createBoxStart, type BoxStart } from '../chat/boxStart';
import { stashComposerPrefill } from '../chat/composerPrefill';
import { matterActionFailure } from './mattersList';

/** Said when the chat was created but this browser would not hold the text for it. */
export const MATTER_STASH_FAILURE =
	'The chat was started, but this browser would not carry your text to it. Copy it before you open the chat.';

/** The start's key: one per matter, so a matter's start never blocks Home's or another's. */
export function matterStartKey(matter: Pick<Project, 'id' | 'archived_at'> | null): string | null {
	if (!matter || matter.archived_at) return null;
	return `matter:${matter.id}`;
}

export function createMatterBoxStart(deps: {
	matter: () => Project | null;
	createChat: (projectId: string | null) => Promise<Chat>;
	navigate: (href: string) => Promise<void> | void;
	focusBox: () => void;
	/** The new chat is listed on the page when its text could not be carried. */
	onStranded: (chat: Chat) => void;
	stash?: (chatId: string, text: string) => boolean;
}): BoxStart {
	// The matter the start was asked in, for the create and the failure's wording.
	let asked: Project | null = null;
	return createBoxStart({
		key: () => {
			asked = deps.matter();
			return matterStartKey(asked);
		},
		create: () => deps.createChat(asked!.id),
		stash: deps.stash ?? ((id, text) => stashComposerPrefill(id, text, getCurrentUser()?.id)),
		navigate: deps.navigate,
		focusBox: deps.focusBox,
		failure: (error) => matterActionFailure(error, 'start', asked?.caller_access),
		strandedMessage: MATTER_STASH_FAILURE,
		onStranded: deps.onStranded
	});
}

/** Bind updates to the visit that mounted the panel, including A → B → A. */
export function matterCallbacks(
	id: string,
	current: () => boolean,
	update: (value: Project) => void,
	archived: () => void
) {
	return {
		update(next: Project) {
			if (current() && next.id === id) update(next);
		},
		archived() {
			if (current()) archived();
		}
	};
}
