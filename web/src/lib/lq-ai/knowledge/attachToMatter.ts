/** Attaching knowledge bases to a matter: the one place the app does it. */
import { attachKnowledgeBase } from '../api/projectKnowledgeBases';
import { getCurrentUser } from '../auth/store';
import { markKnowledgeAttached } from '../getting-started-signals';

/**
 * Attaches each base in turn and stops at the first the server refuses, by throwing. Each one it
 * accepts ticks Home's "Attach a knowledge base" step for the person who asked, so a later refusal
 * does not undo that.
 */
export async function attachToMatter(projectId: string, kbIds: string[]): Promise<void> {
	for (const kbId of kbIds) {
		const person = getCurrentUser()?.id;
		await attachKnowledgeBase(projectId, kbId);
		markKnowledgeAttached(person);
	}
}
