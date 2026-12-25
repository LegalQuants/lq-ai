/**
 * P2.5 — how the Knowledge pages wire their actions. `web/` has no DOM test
 * environment, so the page components cannot be mounted here; these tests
 * read the source and fail if a piece of wiring the unit tests cannot reach
 * is removed: each action's server call, its confirmation and busy state,
 * the upload's wait-for-ready polling and progress, the A2 columns only when
 * present, and the guard that shows no empty line or count on a failed load.
 * The behaviour itself is covered by `wave-m1-final-surfaces.cy.ts` (create,
 * upload, ingest to ready) and `lq-ai-responsive-results.cy.ts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8');
const ROUTES = '../../../routes/lq-ai/(customise)/knowledge';
const list = () => read(`${ROUTES}/+page.svelte`);
const detail = () => read(`${ROUTES}/[id]/+page.svelte`);

describe('the Knowledge list wiring', () => {
	it('loads the active bases and creates with the same call and body', () => {
		const src = list();
		expect(src).toMatch(/kbs = await listKnowledgeBases\(\);/);
		expect(src).toMatch(
			/createKnowledgeBase\(\{\s*name,\s*description: newDescription\.trim\(\) \|\| null\s*\}\)/
		);
		expect(src).toMatch(/kbs = \[created, \.\.\.kbs\];/);
	});

	it('"New knowledge base" sits on the search row and opens the form', () => {
		expect(list()).toMatch(
			/slot="action"[\s\S]*?on:click=\{openCreate\}[\s\S]*?data-testid="lq-ai-knowledge-new-btn"/
		);
	});

	it('the form takes focus when it opens and gives it back when it closes', () => {
		const src = list();
		expect(src).toMatch(/showCreateForm = true;[\s\S]*?await tick\(\);\s*nameInput\?\.focus\(\);/);
		expect(src).toMatch(
			/async function closeCreate[\s\S]*?showCreateForm = false;[\s\S]*?\[data-testid="lq-ai-knowledge-new-btn"\][\s\S]*?\.focus\(\);/
		);
		expect(src).toMatch(/kbs = \[created, \.\.\.kbs\];\s*void closeCreate\(\);/);
	});

	it('Clear filters (list) and Clear search (a base) hand focus to the search box', () => {
		expect(list()).toMatch(
			/async function clearFilters[\s\S]*?await tick\(\);\s*document\.querySelector<HTMLElement>\('\[data-testid="lq-ai-knowledge-search"\]'\)\?\.focus\(\);/
		);
		expect(detail()).toMatch(
			/async function clearSearch[\s\S]*?await tick\(\);\s*pageRoot\.querySelector<HTMLElement>\('\[data-testid="lq-ai-knowledge-doc-search"\]'\)\?\.focus\(\);/
		);
	});

	it('Used in and Last used appear only when the response carries them', () => {
		const src = list();
		expect(src).toMatch(/\$: showUsedIn = hasUsedIn\(kbs\);/);
		expect(src).toMatch(/\$: showLastUsed = hasLastUsed\(kbs\);/);
		expect(src).toMatch(/\{#if showUsedIn\}\s*<LqFilterSelect\s+label="Used in"/);
		expect(src).toMatch(/\{#if showLastUsed\}\s*<LqFilterSelect\s+label="Last used"/);
		// A filter left set cannot hide rows once its column is gone.
		expect(src).toMatch(/usedIn: showUsedIn \? usedInFilter : USED_IN_ANY/);
		expect(src).toMatch(/lastUsed: showLastUsed \? lastUsedFilter : LAST_USED_ANY/);
	});

	it('a failed load shows the error, not an empty line or a count', () => {
		const src = list();
		expect(src).toMatch(/\{:else if !listError \|\| kbs\.length > 0\}/);
		expect(src.match(/role="alert"/g)).toHaveLength(2); // the load error, the create error
	});

	it('after a failed load, no count and no filters claim a whole list', () => {
		const src = list();
		expect(src).toMatch(/\{#if kbs\.length > 0 && !listError\}\s*<LqListCount/);
		expect(src).toMatch(/\{#if !firstLoad && !listError && kbs\.length > 0 && \(showUsedIn \|\| showLastUsed\)\}/);
	});

	it('publishes no page title (the Customise layout owns the header)', () => {
		expect(list()).not.toMatch(/usePageShell\(/);
	});
});

describe('a knowledge base page’s wiring', () => {
	it('Detach confirms in its menu with the old wording and makes the same call', () => {
		const src = detail();
		expect(src).toMatch(
			/id: 'detach',[\s\S]*?destructive: true,[\s\S]*?confirmTitle: detachConfirmTitle\(file\),[\s\S]*?onSelect: \(\) => void detachAndMoveFocus\(file\)/
		);
		expect(src).toMatch(/await detachFileFromKB\(kb\.id, file\.id\);/);
		expect(src).toMatch(/kb = await getKnowledgeBase\(kb\.id\);/);
		expect(src).not.toMatch(/window\.confirm/);
	});

	it('focus moves on only once the Detach has succeeded', () => {
		const src = detail();
		expect(src).toMatch(/onSelect: \(\) => void detachAndMoveFocus\(file\)/);
		expect(src).toMatch(
			/const detached = await handleDetach\(file\);\s*if \(!detached\) return;\s*await tick\(\);[\s\S]*?\(target \?\? search\)\?\.focus\(\);/
		);
		expect(src).toMatch(/return true;\s*\} catch \(e\) \{[\s\S]*?return false;/);
	});

	it('the empty progress line stays in the page, out of the layout', () => {
		const src = detail();
		expect(src).toMatch(/class:lq-kb-progress--idle=\{!uploadStatus\}/);
		expect(src).not.toMatch(/\{#if uploadStatus\}/);
	});

	it('Archive, Unarchive and Delete confirm in the base’s menu, disabled while busy or uploading', () => {
		const src = detail();
		expect(src).toMatch(
			/id: 'delete',\s*\.\.\.kbDeleteEntry\(kb as KB, busy\),\s*destructive: true,[\s\S]*?confirmTitle: deleteConfirmTitle/
		);
		expect(src).toMatch(
			/id: action,[\s\S]*?confirm: true,\s*destructive: action === 'archive',[\s\S]*?disabled: busy,[\s\S]*?confirmTitle: archiveConfirmTitle/
		);
		expect(src).toMatch(/const busy = archiving \|\| deleting \|\| uploading;/);
	});

	it('Archive and Delete make the same calls as before', () => {
		const src = detail();
		expect(src).toMatch(/method: 'PATCH',\s*body: \{ archived: wantArchived \}/);
		expect(src).toMatch(/method: 'DELETE'\s*\}\);\s*void goto\('\/lq-ai\/knowledge'\);/);
	});

	it('the upload keeps its call order, polling and progress', () => {
		const src = detail();
		expect(src).toMatch(
			/const meta = await uploadFile\(picked\);[\s\S]*?const ready = await waitForReady\(meta\.id\);[\s\S]*?await attachFileToKB\(kb\.id, meta\.id\);[\s\S]*?await load\(\);/
		);
		expect(src).toMatch(/waitForFileReady\([\s\S]*?\(await getFile\(fileId\)\)\.ingestion_status,[\s\S]*?setTimeout\(r, ms\)[\s\S]*?30,\s*1000\s*\)/);
		// The picker is cleared after every upload, so the same file can be chosen again.
		expect(src).toMatch(/\} finally \{\s*uploading = false;\s*if \(inputEl\) inputEl\.value = '';/);
		expect(src).toContain('`Uploading ${picked.name}…`');
		expect(src).toContain('`Indexing ${picked.name}…`');
		expect(src).toContain('`Attaching ${picked.name}…`');
		expect(src).toContain("Upload finished but ingestion didn't complete in time.");
		expect(src).toMatch(/role="status"\s*data-testid="lq-ai-knowledge-upload-status"/);
		expect(src).toContain(
			'accept="application/pdf,.pdf,text/plain,text/markdown,.md,.markdown,.txt"'
		);
	});

	it('both upload errors name the picked file', () => {
		const src = detail();
		expect(src).toMatch(
			/if \(!ready\) \{\s*actionError = uploadFailureMessage\(\s*picked\.name,\s*"Upload finished/
		);
		expect(src).toMatch(
			/upload\+attach failed', err\);[\s\S]*?actionError = uploadFailureMessage\(\s*picked\.name,\s*err instanceof Error/
		);
	});

	it('an archived base disables Add and Detach, and stops an upload before it starts', () => {
		const src = detail();
		expect(src).toMatch(/\$: archived = Boolean\(kb\?\.archived_at\);/);
		expect(src).toMatch(
			/if \(!picked \|\| !kb \|\| !kbTakesFile\(kb, archiving \|\| deleting\)\) \{[\s\S]*?return;\s*\}[\s\S]*?await uploadFile\(picked\)/
		);
		expect(src).toMatch(
			/disabled=\{uploading \|\| addBlocked\}\s*aria-describedby=\{archived \? 'lq-kb-archived-note' : undefined\}/
		);
		expect(src).toMatch(/\{#if archived\}[\s\S]*?id="lq-kb-archived-note">\{ARCHIVED_NOTE\}/);
		// Reactive on the flag, so the rows redraw after Archive or Unarchive.
		expect(src).toMatch(/\$: menuItemsFor = \(file: KBFile\) => docMenuItems\(file, archived\);/);
		expect(src).toMatch(/id: 'detach',\s*label: 'Detach',\s*disabled,/);
		expect(src).toMatch(/<KnowledgeDocumentTable[\s\S]*?\{menuItemsFor\}/);
	});

	it('Add document is disabled, and a pick refused, while Archive or Delete is pending (W072)', () => {
		const src = detail();
		expect(src).toMatch(/\$: changing = archiving \|\| deleting;/);
		expect(src).toMatch(/\$: addBlocked = !kb \|\| !kbTakesFile\(kb, changing\);/);
		// The pick is checked when it arrives, not only when the picker opens.
		expect(src).toMatch(
			/async function handleFileSelected[\s\S]*?!kbTakesFile\(kb, archiving \|\| deleting\)[\s\S]*?uploadFailureMessage\(picked\.name, KB_CHANGING_NOTE\)[\s\S]*?inputEl\.value = '';\s*return;[\s\S]*?await uploadFile\(picked\)/
		);
	});

	it('the opened base shows Used in and Last used under its counts', () => {
		expect(detail()).toMatch(/\{kbMetaLine\(kb\)\}<\/p>\s*<KnowledgeBaseUsage \{kb\} \{now\} \/>/);
	});

	it('the opened base moves its clock on at local midnight, as the list does (W076)', () => {
		for (const src of [list(), detail()]) {
			expect(src).toMatch(/function refreshClock\(\): void \{\s*now = new Date\(\);\s*\}/);
			expect(src).toMatch(
				/\$: if \(mounted\) \{\s*clearTimeout\(clockTimer\);\s*clockTimer = setTimeout\(refreshClock, nextKnowledgeRefresh\(/
			);
			expect(src).toMatch(/mounted = true;\s*refreshClock\(\);/);
			expect(src).toMatch(/document\.addEventListener\('visibilitychange', refreshClock\);/);
			expect(src).toMatch(/clearTimeout\(clockTimer\);\s*document\.removeEventListener\('visibilitychange', refreshClock\);/);
		}
		expect(detail()).toMatch(/nextKnowledgeRefresh\(\[\], LAST_USED_ANY, now\)/);
	});

	it('failed documents keep the error tone (main’s red)', () => {
		const css = read('../components/KnowledgeDocumentTable.svelte');
		expect(css).toMatch(/\.lq-kdt-status--failed,\s*\.lq-kdt-status--embed_failed \{\s*background: var\(--lq-error-soft\);\s*color: var\(--lq-error\);/);
		expect(css).toMatch(/\.lq-kdt-reason \{[^}]*color: var\(--lq-error\);/);
	});

	it('the failed-embedding note is driven by the documents', () => {
		expect(detail()).toMatch(/\{#if embedIssues > 0\}/);
		expect(detail()).toMatch(/\$: embedIssues = embedIssueCount\(files\);/);
	});

	it('publishes its title under the Knowledge breadcrumb and adds no h1', () => {
		const src = detail();
		expect(src).toContain("breadcrumb: customiseBreadcrumb('knowledge')");
		expect(src).not.toMatch(/<h1/);
		expect(src).toMatch(/class="lq-kb-title" aria-hidden="true"/);
	});
});
