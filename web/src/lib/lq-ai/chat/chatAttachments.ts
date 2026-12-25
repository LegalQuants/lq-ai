/**
 * The files attached to each chat's draft, with their uploads and ingestion polls.
 *
 * Kept by chat id, outside ChatPanel: an upload that finishes after the person has switched
 * chats (or left for All chats) still joins the chat it was started in, and is there on return.
 * Nothing here reads one chat's files for another. In memory only, so a reload starts empty;
 * a new session empties it.
 */
import { get, writable } from 'svelte/store';

import { filesApi } from '../api';
import { auth, currentSessionGeneration } from '../auth/store';
import type { FileMeta } from '../types';
import { canAttachChatFile } from './attachedFiles';

/** Each chat's attached files, by chat id. */
export const chatAttachments = writable<Record<string, FileMeta[]>>({});
/** Uploads still in flight, counted by chat id. */
export const chatUploads = writable<Record<string, number>>({});

let polls: Record<string, AbortController> = {};

let session = currentSessionGeneration();
auth.subscribe(() => {
	const now = currentSessionGeneration();
	if (now === session) return;
	session = now;
	for (const controller of Object.values(polls)) controller.abort();
	polls = {};
	chatAttachments.set({});
	chatUploads.set({});
});

const filesOf = (chatId: string): FileMeta[] => get(chatAttachments)[chatId] ?? [];

const isSettled = (file: FileMeta): boolean =>
	file.ingestion_status === 'ready' || file.ingestion_status === 'failed';

const countUpload = (chatId: string, by: number): void =>
	chatUploads.update((all) => ({ ...all, [chatId]: (all[chatId] ?? 0) + by }));

/** Uploads `file` and attaches it to `chatId`, whichever chat is open when it finishes. */
export async function uploadToChat(
	chatId: string,
	file: File,
	projectId: string | undefined
): Promise<void> {
	// The backend 422s the whole send when file_ids exceeds the cap
	// (MESSAGE_FILE_IDS_MAX_LEN), so block the attach up front; the panel
	// shows the limit notice + disables the upload button in parallel.
	if (!canAttachChatFile(filesOf(chatId).length)) return;
	const startedIn = currentSessionGeneration();
	countUpload(chatId, 1);
	try {
		const uploaded = await filesApi.uploadFile(file, { project_id: projectId });
		if (startedIn !== currentSessionGeneration()) return;
		// A parallel upload may have taken the last slot under the cap.
		if (!canAttachChatFile(filesOf(chatId).length)) return;
		chatAttachments.update((all) => ({ ...all, [chatId]: [...(all[chatId] ?? []), uploaded] }));
		// Ingestion is async; poll so the chip flips pending -> ready (or
		// failed) instead of showing a stale "pending" forever.
		void pollAttached(chatId, uploaded.id);
	} catch (e) {
		console.error('lq-ai: upload failed', e);
	} finally {
		if (startedIn === currentSessionGeneration()) countUpload(chatId, -1);
	}
}

// Poll a chat-attached file's ingestion status until it reaches a terminal
// state, patching that chat's entry so the panel chip updates. Detach and a
// new session stop the loop.
async function pollAttached(chatId: string, fileId: string): Promise<void> {
	const controller = new AbortController();
	polls[fileId]?.abort();
	polls[fileId] = controller;
	const result = await filesApi.pollFileStatus(fileId, {
		signal: controller.signal,
		onStatus: (latest) => {
			chatAttachments.update((all) => ({
				...all,
				[chatId]: (all[chatId] ?? []).map((f) =>
					f.id === fileId ? { ...f, ingestion_status: latest.ingestion_status } : f
				)
			}));
		}
	});
	if (polls[fileId] === controller) delete polls[fileId];
	if (result.outcome === 'timeout') {
		// Leave the last known status in place — don't fabricate 'failed'.
		console.warn('lq-ai: file ingestion status poll timed out', fileId);
	}
}

/** Picks the status polls up again for a reopened chat (one may have timed out). */
export function resumeChatFilePolls(chatId: string): void {
	for (const file of filesOf(chatId)) {
		if (!isSettled(file) && !polls[file.id]) void pollAttached(chatId, file.id);
	}
}

/** Takes a file off the chat. The file itself is kept and can be attached again later. */
export function detachFromChat(chatId: string, fileId: string): void {
	polls[fileId]?.abort();
	delete polls[fileId];
	chatAttachments.update((all) => ({
		...all,
		[chatId]: (all[chatId] ?? []).filter((f) => f.id !== fileId)
	}));
}
