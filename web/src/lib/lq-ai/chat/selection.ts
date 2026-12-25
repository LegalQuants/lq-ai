import { currentSessionGeneration } from '../auth/store';
import { get } from 'svelte/store';
import { chatsApi, filesApi, messagesApi, projectsApi } from '../api';
import { clearChatUnverified, markChatUnverified, reportChatAccessLost } from '../sidebarLists';
import { chatsStore, messagesStore, projectsStore } from '../stores';
import type { Chat, FileMeta, Project } from '../types';

export async function createListedChat(projectId: string | null): Promise<Chat> {
	const session = currentSessionGeneration();
	const chat = await chatsApi.createChat({ project_id: projectId });
	if (session !== currentSessionGeneration()) throw new Error('Session changed');
	chatsStore.update((chats) => [chat, ...chats.filter((item) => item.id !== chat.id)]);
	return chat;
}

/**
 * The matters list with `project` in it: replaced where it is, added when it is not. The store
 * holds active matters only, so without the add a chat opened from All chats in an archived
 * matter (or the sandbox) would show no matter, and no privileged mark, in its header and details.
 */
export function withProject(projects: Project[], project: Project): Project[] {
	return projects.some((p) => p.id === project.id)
		? projects.map((p) => (p.id === project.id ? project : p))
		: [...projects, project];
}

/**
 * A 404 for a chat means this person can no longer see it: the api answers every unreadable chat
 * with 404. Forget the copy the shell holds and have the sidebar drop it, then say it was denied.
 * A 403 on these reads comes from an account-wide gate (a required password change or MFA
 * enrolment), not from the chat, so it is handled like a network or server error and the chat stays.
 */
function deniedChat(chatId: string, error: unknown): boolean {
	const status = (error as { status?: unknown } | null)?.status;
	if (status !== 404) return false;
	chatsStore.update((chats) => chats.filter((item) => item.id !== chatId));
	clearChatUnverified(chatId);
	reportChatAccessLost(chatId);
	return true;
}

/**
 * Each panel owns its pending lookups and reads, including callbacks after unmount.
 *
 * A chat the api has just returned (`getChat`) is readable, so it opens at once and its messages
 * follow. A chat taken from the shell's copy (or handed in) may no longer be: access can have
 * been removed since it was read. Its title must not be shown or announced until its messages
 * read says it still is (W046), so `hold` takes the open chat off the screen ("Opening the
 * chat…") and the chat opens only once that read has succeeded.
 *
 * Holding a copy of a chat is not permission to show it. If that read fails, the chat stays
 * closed and the error is thrown for the panel to show with a way to try again: a 404 is a
 * denial (the copy is forgotten and the sidebar drops it); anything else (a 500, a network
 * failure, a 403 account gate such as a required password change or MFA enrolment) neither
 * confirms nor denies access, so the copy is kept for the retry but nothing of it is shown.
 *
 * A chat the api has just returned is confirmed, so a failed messages read leaves it open, with
 * its title, and `select` resolves to `{ threadError }` so the panel can say the thread did not
 * load rather than show an empty conversation.
 */
export type ChatSelectResult = { threadError: unknown } | undefined;

export function createChatSelection(
	activate: (chat: Chat) => void,
	setProjectFiles: (files: FileMeta[]) => void,
	hold: () => void = () => undefined
) {
	// A lookup supersedes earlier navigation. The displayed chat can keep loading
	// until the next chat actually opens (the lookup may fail or be cancelled).
	let revision = 0;
	let activeRevision = 0;
	function begin() {
		const ticket = ++revision;
		return () => ticket === revision;
	}

	async function select(target: Chat | string, current = begin()): Promise<ChatSelectResult> {
		if (!current()) return;
		let chat: Chat;
		// Whether the api has just said this person can read the chat.
		let confirmed = false;
		try {
			const held =
				typeof target === 'string' ? get(chatsStore).find((item) => item.id === target) : target;
			if (held) chat = held;
			else {
				chat = await chatsApi.getChat(target as string);
				confirmed = true;
			}
		} catch (error) {
			if (typeof target === 'string') deniedChat(target, error);
			if (current()) throw error;
			return;
		}
		if (!current()) return;
		const read = ++activeRevision;
		if (confirmed) {
			clearChatUnverified(chat.id);
			activate(chat);
		} else {
			// Unverified from the moment its check starts, so the sidebar withholds the title on
			// every page until a read of this chat succeeds, however late or superseded a failure is.
			markChatUnverified(chat.id);
			hold();
		}
		messagesStore.set([]);
		setProjectFiles([]);
		try {
			const page = await messagesApi.listMessages(chat.id, { limit: 100 });
			// The read succeeded, so this person can read the chat, even if it is no longer the one
			// being opened.
			clearChatUnverified(chat.id);
			if (read !== activeRevision) return;
			if (!confirmed) activate(chat);
			messagesStore.set(page.items);
		} catch (error) {
			// A chat the shell already held is not looked up again, so this read is its access
			// check. Unconfirmed, it stays closed whatever the failure: thrown, so the panel says
			// it could not open (a 404 also forgets the copy). Confirmed, it stays open.
			const denied = deniedChat(chat.id, error);
			if (read !== activeRevision) return;
			// Neither confirmed nor denied: the chat stays unverified, its row kept but untitled.
			if (denied || !confirmed) throw error;
			console.error('lq-ai: failed to load messages', error);
			return { threadError: error };
		}
		if (!chat.project_id) return;
		try {
			const project = await projectsApi.getProject(chat.project_id);
			if (read !== activeRevision) return;
			projectsStore.update((projects) => withProject(projects, project));
			const files = await Promise.all(
				(project.attached_file_ids ?? []).map((id) => filesApi.getFile(id).catch(() => null))
			);
			if (read === activeRevision)
				setProjectFiles(files.filter((file): file is FileMeta => file !== null));
		} catch (error) {
			if (read === activeRevision) console.error('lq-ai: failed to load project context', error);
		}
	}

	function dispose() {
		revision++;
		activeRevision++;
	}

	return { begin, select, dispose };
}
