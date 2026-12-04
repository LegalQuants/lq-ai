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

	it('publishes no page title (the Customise layout owns the header)', () => {
		expect(list()).not.toMatch(/usePageShell\(/);
	});
});

describe('a knowledge base page’s wiring', () => {
	it('Detach confirms in its menu with the old wording and makes the same call', () => {
		const src = detail();
		expect(src).toMatch(
			/id: 'detach',[\s\S]*?destructive: true,[\s\S]*?confirmTitle: detachConfirmTitle\(file\),[\s\S]*?onSelect: \(\) => void handleDetach\(file\)/
		);
		expect(src).toMatch(/await detachFileFromKB\(kb\.id, file\.id\);/);
		expect(src).toMatch(/kb = await getKnowledgeBase\(kb\.id\);/);
		expect(src).not.toMatch(/window\.confirm/);
	});

	it('focus moves on after a confirmed Detach', () => {
		expect(detail()).toMatch(/onAfterConfirm=\{\(file\) => void focusAfterDetach\(file\)\}/);
	});

	it('Archive, Unarchive and Delete confirm in the base’s menu, disabled while busy', () => {
		const src = detail();
		expect(src).toMatch(
			/id: 'delete',[\s\S]*?destructive: true,[\s\S]*?disabled: busy,[\s\S]*?confirmTitle: deleteConfirmTitle/
		);
		expect(src).toMatch(
			/id: action,[\s\S]*?destructive: true,[\s\S]*?disabled: busy,[\s\S]*?confirmTitle: archiveConfirmTitle/
		);
		expect(src).toMatch(/const busy = archiving \|\| deleting;/);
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
		expect(src).toMatch(/async function waitForReady\(fileId: string, maxAttempts = 30\)/);
		expect(src).toMatch(/setTimeout\(r, 1000\)/);
		expect(src).toContain('`Uploading ${picked.name}…`');
		expect(src).toContain('`Indexing ${picked.name}…`');
		expect(src).toContain('`Attaching ${picked.name}…`');
		expect(src).toContain("Upload finished but ingestion didn't complete in time.");
		expect(src).toMatch(/role="status" data-testid="lq-ai-knowledge-upload-status"/);
		expect(src).toContain(
			'accept="application/pdf,.pdf,text/plain,text/markdown,.md,.markdown,.txt"'
		);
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
