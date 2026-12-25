import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { filesApi } from '../api';
import { clearSession, setSession } from '../auth/store';
import {
	chatAttachments,
	chatUploads,
	detachFromChat,
	resumeChatFilePolls,
	uploadToChat
} from '../chat/chatAttachments';
import type { FileMeta } from '../types';

vi.mock('../api', () => ({ filesApi: { uploadFile: vi.fn(), pollFileStatus: vi.fn() } }));

const meta = (id: string, status: FileMeta['ingestion_status'] = 'pending'): FileMeta => ({
	id,
	filename: `${id}.txt`,
	mime_type: 'text/plain',
	size_bytes: 1,
	owner_id: 'u1',
	created_at: '',
	ingestion_status: status
});
const blob = {} as File;
const ids = (chatId: string) => (get(chatAttachments)[chatId] ?? []).map((f) => f.id);
const signIn = () =>
	setSession({
		access_token: 't',
		expires_in: 900,
		user: {
			id: 'u1',
			email: 'a@b',
			is_admin: false,
			must_change_password: false,
			mfa_enabled: false,
			created_at: '2026-01-01T00:00:00Z'
		}
	});

function heldUpload() {
	let finish!: (file: FileMeta) => void;
	vi.mocked(filesApi.uploadFile).mockReturnValueOnce(new Promise((yes) => (finish = yes)));
	return (file: FileMeta) => finish(file);
}

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(filesApi.pollFileStatus).mockReturnValue(new Promise(() => undefined));
	signIn();
});
afterEach(clearSession);

it('keeps a late upload on the chat it was started in, and on no other', async () => {
	vi.mocked(filesApi.uploadFile).mockResolvedValueOnce(meta('b1', 'ready'));
	await uploadToChat('b', blob, undefined);
	const finish = heldUpload();
	const upload = uploadToChat('a', blob, 'matter-a');
	// Only chat A is uploading; the person has moved to B meanwhile.
	expect(get(chatUploads)).toMatchObject({ a: 1, b: 0 });
	finish(meta('a1'));
	await upload;
	expect(ids('a')).toEqual(['a1']);
	expect(ids('b')).toEqual(['b1']);
	expect(get(chatUploads).a).toBe(0);
	expect(filesApi.uploadFile).toHaveBeenLastCalledWith(blob, { project_id: 'matter-a' });
});

it('patches the owning chat as ingestion finishes', async () => {
	vi.mocked(filesApi.uploadFile).mockResolvedValueOnce(meta('a1'));
	await uploadToChat('a', blob, undefined);
	const [, opts] = vi.mocked(filesApi.pollFileStatus).mock.calls[0];
	opts!.onStatus!(meta('a1', 'ready'));
	expect(get(chatAttachments).a[0].ingestion_status).toBe('ready');
});

it('polls an unfinished file again on return only when no poll is running', async () => {
	vi.mocked(filesApi.uploadFile).mockResolvedValueOnce(meta('a1'));
	vi.mocked(filesApi.pollFileStatus).mockResolvedValueOnce({ outcome: 'timeout' });
	await uploadToChat('a', blob, undefined);
	await new Promise((done) => setTimeout(done));
	resumeChatFilePolls('a');
	resumeChatFilePolls('a');
	expect(filesApi.pollFileStatus).toHaveBeenCalledTimes(2);
});

it('detaches from that chat and stops its poll', async () => {
	vi.mocked(filesApi.uploadFile).mockResolvedValueOnce(meta('a1'));
	await uploadToChat('a', blob, undefined);
	detachFromChat('a', 'a1');
	expect(ids('a')).toEqual([]);
	expect(vi.mocked(filesApi.pollFileStatus).mock.calls[0][1]!.signal!.aborted).toBe(true);
});

it('holds a chat to sixteen files', async () => {
	vi.mocked(filesApi.uploadFile).mockImplementation(async () => meta(`f${Math.random()}`, 'ready'));
	for (let i = 0; i < 17; i++) await uploadToChat('a', blob, undefined);
	expect(ids('a')).toHaveLength(16);
	expect(filesApi.uploadFile).toHaveBeenCalledTimes(16);
});

it('forgets everything on sign-out, including an upload still in flight', async () => {
	vi.mocked(filesApi.uploadFile).mockResolvedValueOnce(meta('a1', 'ready'));
	await uploadToChat('a', blob, undefined);
	const finish = heldUpload();
	const upload = uploadToChat('a', blob, undefined);
	clearSession();
	expect(get(chatAttachments)).toEqual({});
	signIn();
	finish(meta('late', 'ready'));
	await upload;
	expect(ids('a')).toEqual([]);
	expect(get(chatUploads)).toEqual({});
});

it('is what the chat panel shows: the open chat’s files, not a list reset on a switch', () => {
	const panel = readFileSync('src/lib/lq-ai/components/ChatPanel.svelte', 'utf8');
	expect(panel).toContain("$: chatFiles = $chatAttachments[$activeChatStore?.id ?? ''] ?? [];");
	expect(panel).not.toMatch(/\bchatFiles = \[\]/);
	expect(panel).toContain('await uploadToChat(chat.id, file,');
});
