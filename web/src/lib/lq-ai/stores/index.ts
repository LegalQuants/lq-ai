/**
 * Reactive stores driving the LQ.AI chat shell.
 *
 * - `projectsStore`: the user's active matters, plus the matter of an open chat in an archived
 *   one (the chat header and Chat details read it).
 * - `chatsStore`: the user's active chats (the sidebar lays them over its own list).
 * - `skillsStore`: list of available skills (skill picker source).
 * - `activeChatStore`: the currently-open chat (header + main pane).
 * - `messagesStore`: messages for the active chat (streaming-aware).
 */
import { writable, type Writable } from 'svelte/store';

import type { Chat, Message, Project, SkillSummary } from '../types';

export const projectsStore: Writable<Project[]> = writable([]);
export const chatsStore: Writable<Chat[]> = writable([]);
export const skillsStore: Writable<SkillSummary[]> = writable([]);
export const activeChatStore: Writable<Chat | null> = writable(null);
export const messagesStore: Writable<Message[]> = writable([]);
