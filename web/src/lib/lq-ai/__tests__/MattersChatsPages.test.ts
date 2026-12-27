/**
 * P2.3: the matter page, All matters and All chats, and the chat screen without its list column.
 * No DOM test environment exists, so components are rendered with `svelte/server` and the wiring
 * a server render cannot reach (requests, focus, navigation) is read from the source.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

import type { Project } from '../types';
import MatterListName from '../components/MatterListName.svelte';
import MatterRailMetadata from '../components/MatterRailMetadata.svelte';
import MessageBox from '../components/MessageBox.svelte';
import {
	matterBoxChip,
	matterBoxPlaceholder,
	matterTierNote,
	openMatterFailure
} from '../matters/mattersList';
import { openChatFailure, openThreadFailure } from '../chat/chatsList';
import { stashComposerPrefill } from '../chat/composerPrefill';
import { withProject } from '../chat/selection';

const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(resolve(here, path), 'utf8');
const markupOf = (source: string) => source.slice(source.lastIndexOf('</script>'));

function matter(over: Partial<Project> = {}): Project {
	return {
		id: 'm1',
		name: 'Kestrel Logistics — MSA renewal',
		slug: 'kestrel',
		description: 'Renegotiating the MSA.',
		owner_id: 'u1',
		privileged: false,
		minimum_inference_tier: null,
		attached_file_ids: [],
		attached_skill_names: [],
		attached_knowledge_base_ids: [],
		archived_at: null,
		share_scope: 'personal',
		created_at: '2026-10-01T12:00:00Z',
		updated_at: '2026-10-20T12:00:00Z',
		...over
	};
}

describe('the matter page’s words', () => {
	it('says what new chats start with, or nothing', () => {
		expect(
			matterBoxChip(matter({ attached_skill_names: ['a', 'b'], attached_knowledge_base_ids: ['k'] }))
		).toBe('2 skills and 1 knowledge base from the matter');
		expect(matterBoxChip(matter({ attached_skill_names: ['a'] }))).toBe('1 skill from the matter');
		expect(matterBoxChip(matter({ attached_knowledge_base_ids: ['k', 'l'] }))).toBe(
			'2 knowledge bases from the matter'
		);
		expect(matterBoxChip(matter({ attached_file_ids: ['f'] }))).toBeNull();
	});

	it('asks for a privileged chat in a privileged matter, and names its tier floor', () => {
		expect(matterBoxPlaceholder({ privileged: true })).toBe('Start a privileged chat in this matter…');
		expect(matterBoxPlaceholder({ privileged: false })).toBe('Start a chat in this matter…');
		expect(matterTierNote(2)).toBe('Only models at Tier 2 or stronger can answer here.');
		expect(matterTierNote(1)).toBe('Only Tier 1 models can answer here.');
		expect(matterTierNote(null)).toBeNull();
	});

	it('says a refused or missing matter or chat is either, without guessing which', () => {
		expect(openMatterFailure({ status: 404 })).toBe(
			'This matter does not exist, or you do not have access to it.'
		);
		expect(openMatterFailure({ status: 403 })).toBe('You do not have access to this matter.');
		expect(openMatterFailure(new Error('boom'))).toBe("Couldn't load this matter: boom");
		expect(openChatFailure({ status: 404 })).toBe(
			'This chat does not exist, or you do not have access to it.'
		);
		expect(openChatFailure(new Error('down'))).toBe("Couldn't open this chat: down");
		expect(openChatFailure(null)).toBe("Couldn't open this chat: unknown error");
	});
});

describe('the prefill that carries text to a new chat, bound to that chat', () => {
	it('is taken by ChatPanel only for the chat it opens, and written by both pages for a new chat', () => {
		const panel = read('../components/ChatPanel.svelte');
		expect(panel).toContain('const prefill = takeComposerPrefill(chat.id, $auth.user?.id);');
		expect(panel).not.toContain('sessionStorage');
		const saved = read('../../../routes/lq-ai/(customise)/saved-prompts/+page.svelte');
		expect(saved).toContain('create: () => createListedChat(null),');
		expect(saved).toContain('stash: (chatId) => stashComposerPrefill(chatId, text, getCurrentUser()?.id),');
		expect(saved).toContain('open: (chat) => goto(chatHref(chat.id))');
		expect(saved).toContain('const useInChat = singleFlight(');
		expect(saved).not.toContain("goto('/lq-ai/chats')");
	});

	it('reports a browser that refuses storage, so the text is not lost', () => {
		const refusing = {
			setItem: () => {
				throw new Error('QuotaExceededError');
			}
		};
		expect(stashComposerPrefill('c1', 'Draft', 'user', refusing)).toBe(false);
		expect(stashComposerPrefill('c1', 'Draft', 'user', undefined)).toBe(false);
		expect(stashComposerPrefill('c1', 'Draft', 'user', { setItem: vi.fn() })).toBe(true);
	});
});

describe('an open chat in a matter the store did not list', () => {
	it('adds the matter, so its name and privileged mark show; replaces one already there', () => {
		const a = matter({ id: 'a', name: 'A' });
		const archived = matter({ id: 'z', name: 'Old', archived_at: '2026-01-01T00:00:00Z', privileged: true });
		expect(withProject([a], archived).map((p) => p.id)).toEqual(['a', 'z']);
		const renamed = matter({ id: 'a', name: 'A2' });
		expect(withProject([a, archived], renamed).map((p) => p.name)).toEqual(['A2', 'Old']);
	});
});

describe('All matters: the Matter cell', () => {
	it('links the name to the matter and keeps every governance mark', () => {
		const html = render(MatterListName, {
			props: {
				matter: matter({ privileged: true, minimum_inference_tier: 2, archived_at: '2026-11-01T00:00:00Z' })
			}
		}).body;
		expect(html).toMatch(/<a[^>]*href="\/lq-ai\/matters\/m1"[^>]*>Kestrel Logistics — MSA renewal<\/a>/);
		expect(html).toContain('Renegotiating the MSA.');
		expect(html).toContain('aria-label="Privileged"');
		expect(html).toContain('Tier 2 or stronger');
		expect(html).toContain('Archived');
	});

	it('draws no marks or description for a plain matter', () => {
		const html = render(MatterListName, { props: { matter: matter({ description: null }) } }).body;
		expect(html).not.toContain('lq-matter-marks');
		expect(html).not.toContain('lq-matter-desc');
	});
});

describe('the matter page’s title block', () => {
	it('puts Edit details and the ⋯ menu beside the title, then slug and date, description and marks', () => {
		const html = render(MatterRailMetadata, {
			props: { matter: matter({ privileged: true, minimum_inference_tier: 2 }) }
		}).body;
		expect(html).toMatch(/<h2[^>]*>(<!--[^>]*-->)*Kestrel Logistics — MSA renewal(<!--[^>]*-->)*<\/h2>/);
		expect(html).toContain('aria-label="Edit details of Kestrel Logistics — MSA renewal"');
		expect(html).toContain('aria-label="More actions for Kestrel Logistics — MSA renewal"');
		expect(html).toContain('kestrel');
		expect(html).toMatch(/updated <time datetime="2026-10-20T12:00:00Z">20 Oct( 2026)?<\/time>/);
		expect(html).toContain('aria-label="Privileged"');
		expect(html).toContain('Tier 2 or stronger');
		expect(html).not.toContain('Archive matter');
	});

	it('offers no edit or archive on an archived matter, and says it is archived', () => {
		const html = render(MatterRailMetadata, {
			props: { matter: matter({ archived_at: '2026-11-01T00:00:00Z' }) }
		}).body;
		expect(html).not.toContain('Edit details');
		expect(html).not.toContain('More actions');
		expect(html).toContain('Archived');
	});

	it('archives from the ⋯ menu with a confirmation, through the same request', () => {
		const source = read('../components/MatterRailMetadata.svelte');
		expect(source).toMatch(/id: 'archive',[\s\S]*?destructive: true,[\s\S]*?confirmTitle: 'Archive this matter\?/);
		expect(source).toContain('onSelect: () => void confirmArchive()');
		expect(source).toContain('projectsApi.patchProject(matter.id, ARCHIVE_MATTER_PATCH)');
		// The edit form still saves name, description, privilege and tier with one PATCH.
		expect(source).toMatch(
			/patchProject\(matter\.id, \{\s*name: editName\.trim\(\),\s*description: editDescription\.trim\(\) \|\| null,\s*privileged: editPrivileged,\s*minimum_inference_tier: editTierFloor \?\? null\s*\}\)/
		);
	});
});

describe('the message box on the matter page', () => {
	it('names its button for what it does when it does not send', () => {
		const html = render(MessageBox, { props: { sendLabel: 'Open in a new chat' } }).body;
		expect(html).toMatch(/data-testid="lq-ai-send-btn"/);
		expect(html).toContain('aria-label="Open in a new chat"');
		expect(render(MessageBox, { props: {} }).body).toContain('aria-label="Send"');
		// It sends nothing, so while its chat is created it says so (P2.2 review).
		expect(render(MessageBox, { props: { sendLabel: 'Open in a new chat', sending: true } }).body).toContain(
			'aria-label="Opening…"'
		);
	});

	const page = read('../../../routes/lq-ai/matters/[id]/+page.svelte');
	const markup = markupOf(page);

	it('creates the chat in the matter, carries the text and opens the chat', () => {
		// The decisions live in matters/matterBoxStart.ts and chat/boxStart.ts (boxStart.test.ts).
		expect(page).toContain('const start = createMatterBoxStart({');
		expect(page).toContain('matter: () => matter,');
		expect(page).toContain('createChat: createListedChat,');
		expect(page).toContain('onDestroy(start.destroy);');
		expect(markup).toContain('onSend={() => void start.activate()}');
		expect(markup).toContain('on:keydown={start.keydown}');
		expect(markup).toContain('readonly={startBusy}');
		expect(markup).toContain('sendLabel="Open in a new chat"');
		expect(markup).toContain('placeholder={matterBoxPlaceholder(matter)}');
	});

	it('is not offered on an archived matter, which says why', () => {
		expect(markup).toMatch(/\{#if archived\}\s*<LqText[^>]*data-testid="matter-archived-note"/);
	});

	it('lists every author’s chats as links to the chat screen, says when they fail, and keeps the proposals', () => {
		expect(page).toContain('await chatsApi.listAllChats({ project_id: id })');
		expect(markup).toContain('href={chatHref(chat.id)}');
		expect(markup).toContain("Couldn't load this matter's chats.");
		expect(markup).toContain('aria-label="Context proposals"');
		expect(page).not.toContain('ChatPanel');
	});

	it('drops the previous matter, its chats and its draft when the address names another', () => {
		expect(page).toMatch(
			/if \(matter\?\.id !== id\) \{\s*matter = null;\s*chats = \[\];\s*start\.reset\(\);\s*\}/
		);
	});

	it('gives the box the width at 320 px: narrow column sides, the box to the main area’s edges', () => {
		// With the 48 px left strip, the 16 px sides left the textarea 201 px wide at 320 px
		// (the E2E floor is 240 px). Both rules sit under one breakpoint and cancel exactly.
		const narrow = /@media \(max-width: 360px\) \{([\s\S]*?)\n\t\}/.exec(page)?.[1] ?? '';
		expect(narrow).toMatch(
			/\.matter-column \{\s*padding-left: var\(--lq-space-2\);\s*padding-right: var\(--lq-space-2\);\s*\}/
		);
		expect(narrow).toMatch(
			/\.matter-start \{\s*margin-left: calc\(-1 \* var\(--lq-space-2\)\);\s*margin-right: calc\(-1 \* var\(--lq-space-2\)\);\s*\}/
		);
		const box = read('../components/MessageBox.svelte');
		expect(box).toMatch(
			/@media \(max-width: 351px\) \{\s*\.lq-message-box \{\s*padding-inline: 11px;/
		);
	});

	it('heads the page "All matters / <matter>"', () => {
		expect(page).toMatch(
			/title: matter\.name, breadcrumb: \[\{ label: 'All matters', href: '\/lq-ai\/matters' \}\]/
		);
	});
});

describe('All matters: wiring', () => {
	const page = read('../../../routes/lq-ai/matters/+page.svelte');
	const markup = markupOf(page);

	it('asks the api for archived matters only under Status: Archived, as Show archived did', () => {
		expect(page).toContain("projectsApi.listProjects(next === 'archived' ? { archived: true } : {})");
		expect(markup).toMatch(/label="Status"[\s\S]*?onValueChange=\{onStatus\}/);
	});

	it('puts a failed status change back, keeping the rows it has', () => {
		expect(page).toMatch(/catch \(e\) \{[\s\S]*?status = loadedStatus;/);
		expect(markup).toContain('{:else if !error || matters.length > 0}');
	});

	it('keeps New matter in the header, opening the same dialog', () => {
		expect(page).toMatch(/label: 'New matter',\s*variant: 'primary',\s*onSelect: openNewModal/);
		expect(markup).toContain('<NewMatterModal');
	});
});

describe('All chats: wiring', () => {
	const source = read('../components/AllChats.svelte');
	const route = read('../../../routes/lq-ai/chats/+page.svelte');

	it('shows the list when no chat is open, and the chat when one is', () => {
		expect(route).toMatch(/\{#if initialChatId\}[\s\S]*<ChatPanel[\s\S]*\{:else\}[\s\S]*<AllChats initialMatter=\{matterParam\} \/>/);
	});

	it('asks the api by status and matter, a page at a time', () => {
		expect(source).toMatch(
			/chatsApi\.listChats\(\{\s*project_id: projectId \?\? undefined,\s*archived: status === 'archived',\s*cursor,\s*limit: CHATS_PAGE_SIZE\s*\}\)/
		);
		expect(source).toContain('const list = createChatListLoader(');
		expect(source).toContain('const outcome = await list.load(nextStatus, projectId);');
		expect(source).toContain('const added = await list.loadMore();');
	});

	it('marks a privileged matter with the Privileged pill the old chat list drew', () => {
		expect(source).toMatch(
			/\{#if where\.matter\.privileged\}[\s\S]{0,300}<TrustPill variant="secure" tone="slate" lock label="Privileged" \/>/
		);
	});

	it('puts Status and Matter back to what the rows were loaded for when a load fails', () => {
		expect(source).toMatch(
			/if \(outcome !== 'failed'\) return;\s*const loaded = list\.current\(\);\s*status = loaded\.status;\s*if \(matterToRequest\(matter\) !== loaded\.matter\) matter = loaded\.matter \?\? MATTER_ALL;/
		);
	});

	it('says a matter it cannot find is not available, rather than empty', () => {
		expect(source).toContain(
			'$: matterUnavailable = mattersLoaded && loadedMatter !== null && !matters.has(loadedMatter);'
		);
		expect(source).toContain("'This matter is not available: it does not exist, or you do not have access to it.'");
		expect(source).toContain('noun={chatCountNoun(loadedStatus, complete)}');
	});

	it('names matters from both the active and the archived list', () => {
		expect(source).toContain('projectsApi.listProjects({ includeSandbox: true })');
		expect(source).toContain('projectsApi.listProjects({ archived: true })');
	});

	it('gives a total only for a complete list, and says when older chats are not loaded', () => {
		expect(source).toContain('total={complete && narrowed ? items.length : undefined}');
		expect(source).toContain('data-testid="lq-ai-chats-load-more"');
	});

	it('starts a chat outside any matter from the header, keeping the old button’s test id', () => {
		expect(source).toContain('create: () => createListedChat(target)');
		// In the matter the list shows (as on ?project_id=), unless it is archived.
		expect(source).toContain('$: newChatMatter = newChatMatterFor(loadedMatter, matters);');
		expect(source).toContain('const newChat = singleFlight(');
		expect(source).toContain('open: (chat) => goto(chatHref(chat.id))');
		expect(source).toContain("testId: 'lq-ai-new-chat-btn'");
	});
});

describe('the chat screen without its list column', () => {
	const panel = read('../components/ChatPanel.svelte');

	it('mounts no chat list, archived toggle or project filter', () => {
		for (const gone of ['ChatSidebar', 'ChatListDrawer', 'CompactPanel', 'archivedToggle', 'projectIdFilter', 'showChatList'])
			expect(panel, gone).not.toContain(gone);
	});

	it('opens its chat first, without loading the whole chat or matter list', () => {
		// The chat's own matter comes from GET /projects/{id} (chat/selection, withProject).
		expect(panel).not.toContain('listAllChats');
		expect(panel).not.toContain('projectsApi.listProjects');
		expect(panel).not.toContain('projectsStore.set(');
		expect(panel).toMatch(
			/onMount\(\(\) => \{[\s\S]*?void (selectChat|openUrlChat)\([\s\S]*?void loadCatalogues\(\);\s*\}\);/
		);
		// The remembered model is taken again once the models arrive after the chat opened.
		expect(panel).toMatch(/if \(request === catalogueRequest && open\) hydratePersistedModel\(open\);/);
	});

	it('lets the open chat go with the panel, so the next mount and the sidebar do not show it', () => {
		expect(panel).toMatch(
			/onDestroy\(\(\) => \{\s*clearShellContext\(shellOwner\);\s*activeChatStore\.set\(null\);\s*messagesStore\.set\(\[\]\);/
		);
	});

	it('shows no earlier chat under an address it cannot open', () => {
		expect(panel).toMatch(
			/if \(current\(\)\) \{[\s\S]{0,400}activeChatStore\.set\(null\);\s*messagesStore\.set\(\[\]\);\s*urlChatError = openChatFailure\(e\);/
		);
		expect(panel).toMatch(/activeChatStore\.set\(chat\);\s*urlChatError = null;/);
	});

	it('offers Try again for any failure but a 404, and says when a thread did not load (W046)', () => {
		expect(panel).toContain("urlChatRetry = (e as { status?: unknown } | null)?.status !== 404;");
		expect(panel).toMatch(
			/if \(current\(\) && result\?\.threadError\) threadError = openThreadFailure\(result\.threadError\);/
		);
		const markup = markupOf(panel);
		expect(markup).toMatch(/\{#if urlChatRetry\}\s*<button[\s\S]*?on:click=\{retryUrlChat\}>Try again<\/button/);
		// A thread that did not load is never drawn as an empty conversation.
		expect(markup).toMatch(
			/\{#if activeChat && threadError\}[\s\S]*?role="alert">\{threadError\}[\s\S]*?\{:else if activeChat\}\s*<MessageList/
		);
	});

	it('names an account gate instead of calling it lost access (W046)', () => {
		const gate = Object.assign(new Error('Password change required'), {
			status: 403,
			code: 'password_change_required'
		});
		expect(openChatFailure(gate)).toBe(
			"Couldn't open this chat until your account is updated: Password change required"
		);
		expect(openChatFailure({ status: 403 })).toBe('You do not have access to this chat.');
		expect(openThreadFailure(new Error('down'))).toBe("Couldn't load this chat's messages: down");
	});

	it('says so when the chat in the address cannot be opened', () => {
		expect(panel).toContain('urlChatError = openChatFailure(e);');
		expect(markupOf(panel)).toMatch(/\{#if urlChatError\}\s*<p class="lq-chat-open-error" role="alert">/);
	});
});
