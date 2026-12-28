import { sendMessage } from '../api/messages';
import { getCurrentUser } from '../auth/store';
import { markSkillRun } from '../getting-started-signals';
import type { MessageCreate, MessagePostResponse } from '../types';

/** Sends one "Try it" turn; its answer can tick Home's "Run a skill on a document" step. */
export async function sendTryItTurn(
	chatId: string,
	body: MessageCreate
): Promise<MessagePostResponse> {
	const sender = getCurrentUser()?.id;
	const reply = await sendMessage(chatId, body);
	markSkillRun(sender, reply);
	return reply;
}
