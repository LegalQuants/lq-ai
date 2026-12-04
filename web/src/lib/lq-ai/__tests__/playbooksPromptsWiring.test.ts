/**
 * P2.6 — how the Playbooks and Saved prompts pages wire what unit tests cannot
 * reach. `web/` has no DOM test environment, so the pages cannot be mounted;
 * these tests read the source and fail if a piece of wiring is removed: the
 * run path (Apply → the unchanged execute dialog), the result page's polling
 * (byte-for-byte as before: its stop condition and its 3 s interval), what the
 * page says when a poll fails, each saved-prompt action's server call and
 * confirmation, and "Use in chat". The flows themselves are covered by
 * `m3-a4-playbook-execution.cy.ts`, `lq-ai-responsive-results.cy.ts` and
 * `wave-m1-final-surfaces.cy.ts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8');
const ROUTES = '../../../routes/lq-ai';
const list = () => read(`${ROUTES}/(customise)/playbooks/+page.svelte`);
const result = () => read(`${ROUTES}/playbook-executions/[id]/+page.svelte`);
const prompts = () => read(`${ROUTES}/(customise)/saved-prompts/+page.svelte`);
const modal = () => read('../components/PlaybookExecuteModal.svelte');

describe('the Playbooks list', () => {
	it('loads with the same call and sorts by name', () => {
		expect(list()).toMatch(
			/const fetched = await listPlaybooks\(\);\s*playbooks = sortPlaybooksByName\(fetched\);/
		);
	});

	it('Apply opens the execute dialog for that playbook, and nothing else runs it', () => {
		const src = list();
		expect(src).toContain('onApply={openExecute}');
		expect(src).toMatch(/selectedPlaybook = p;/);
		expect(src).toMatch(
			/\{#if selectedPlaybook\}\s*<PlaybookExecuteModal playbook=\{selectedPlaybook\} on:close=\{closeExecute\} \/>/
		);
		expect(src).not.toContain('executePlaybook');
	});

	it('gives focus back to the Apply button when the dialog closes', () => {
		expect(list()).toMatch(
			/selectedPlaybook = null;[\s\S]*?await tick\(\);\s*if \(opener\?\.isConnected\) opener\.focus\(\);/
		);
	});

	it('"Generate from prior agreements" sits on the search row and goes to the generator', () => {
		expect(list()).toMatch(
			/slot="action"\s*href="\/lq-ai\/playbooks\/easy"[\s\S]*?data-testid="lq-playbooks-generate-cta"/
		);
	});

	it('shows no count after a failed load', () => {
		expect(list()).toContain('{#if !loading && !listError && playbooks.length > 0}');
	});
});

describe('the execute dialog (the run path) is untouched', () => {
	it('keeps its gate, its double-submit guard and its one call', () => {
		const src = modal();
		expect(src).toContain('if (!selectedDocumentId) return;');
		expect(src).toContain('disabled={!selectedDocumentId || executing}');
		expect(src).toMatch(
			/executePlaybook\(playbook\.id, \{\s*target_document_id: selectedDocumentId\s*\}\)/
		);
		expect(src).toContain('await goto(`/lq-ai/playbook-executions/${exec.id}`);');
	});
});

describe('the result page', () => {
	it('polls as before: every 3 s until completed or error, and a failure is not rescheduled', () => {
		const src = result();
		expect(src).toContain(
			[
				'	async function loadOnce(): Promise<void> {',
				'		if (!executionId) return;',
				'		loadError = null;',
				'		try {',
				'			const exec = await getPlaybookExecution(executionId);',
				'			execution = exec;',
				'			if (playbook === null) {',
				'				playbook = await getPlaybook(exec.playbook_id);',
				'			}',
				'			scheduleNextPoll();',
				'		} catch (err) {',
				"			loadError = err instanceof LQAIApiError ? err.message : 'Failed to load execution.';",
				'		} finally {',
				'			loading = false;',
				'		}',
				'	}'
			].join('\n')
		);
		expect(src).toContain(
			"const terminal = execution.status === 'completed' || execution.status === 'error';"
		);
		expect(src).toContain('pollTimer = setTimeout(loadOnce, 3000);');
		expect(src).toMatch(/onMount\(loadOnce\);\s*onDestroy\(\(\) => \{\s*if \(pollTimer\) clearTimeout\(pollTimer\);/);
	});

	it('says when a request failed after the run was shown, and stops claiming to refresh', () => {
		const src = result();
		// Only a failed poll of the run says "Couldn't refresh" (not a failed name lookup).
		expect(src).toContain(
			'$: problem = resultLoadProblem(loadError, execution !== null, playbook !== null);'
		);
		expect(src).toMatch(
			/\{#if problem === 'refresh'\}\s*<!--[\s\S]*?-->\s*<p[^>]*role=\{execution\.status === 'error' \? 'status' : 'alert'\}[^>]*data-testid="lq-pbx-refresh-error"/
		);
		expect(src).toContain('runningNote(\n\t\t\t\t\texecution.status,\n\t\t\t\t\tloadError !== null\n\t\t\t\t)');
	});

	it('keeps the failed run visible, and hides results on an error as before', () => {
		const src = result();
		expect(src).toMatch(
			/\{#if execution\.status === 'error'\}\s*<p[^>]*role="alert"[^>]*data-testid="lq-pbx-execution-error"[^>]*>\s*Execution failed: \{execution\.error \?\? 'unknown error'\}/
		);
		expect(src).toContain("{:else if execution.status === 'completed' && execution.results}");
		expect(src).toContain('data-testid="lq-pbx-no-results"');
	});

	it('carries "Customise / Playbooks" before the playbook name', () => {
		expect(result()).toMatch(
			/pageShell\.header\(\{\s*title: playbook\?\.name \?\? 'Playbook result',\s*breadcrumb: customiseBreadcrumb\('playbooks'\)\s*\}\)/
		);
	});

	it('selects a position into the right sidebar, focus going in and coming back', () => {
		const src = result();
		expect(src).toMatch(/pageShell\.select\(location, \{\s*label: 'Position',\s*component: PlaybookPositionDetails/);
		expect(src).toMatch(/showDetails\(position\);[\s\S]*?await tick\(\);\s*focusRightSidebar\(\);/);
		expect(src).toMatch(/aria-pressed=\{selected\}/);
		expect(src).toMatch(/setTimeout\(\(\) => \{\s*if \(!destroyed\) positionButton\(id\)\?\.focus\(\);/);
	});

	it('drops the selection when a filter hides it', () => {
		expect(result()).toMatch(
			/if \(!visible\.some\(\(p\) => p\.position_id === selectedId\)\) \{\s*returnFocusId = null;\s*pageShell\.clearSelection\(\);/
		);
	});
});

describe('the Saved prompts page', () => {
	it('loads, creates and updates with the same calls and bodies', () => {
		const src = prompts();
		expect(src).toContain('prompts = await savedPromptsApi.listSavedPrompts();');
		expect(src).toContain('await savedPromptsApi.createSavedPrompt({ name, prompt_text, tags });');
		expect(src).toContain(
			'await savedPromptsApi.updateSavedPrompt(editing.id, { name, prompt_text, tags });'
		);
	});

	it('guards Save against a second click while it saves', () => {
		expect(prompts()).toMatch(/if \(!saving\) void save\(\);/);
	});

	it('deletes only from the confirmed menu entry, with the old question, and no browser dialog', () => {
		const src = prompts();
		expect(src).toMatch(
			/id: 'delete',\s*label: 'Delete',\s*destructive: true,\s*confirmTitle: deleteConfirmTitle\(prompt\),\s*confirmLabel: 'Delete',\s*onSelect: \(\) => void remove\(prompt\)/
		);
		expect(src).toContain('await savedPromptsApi.deleteSavedPrompt(prompt.id);');
		expect(src).not.toMatch(/\bconfirm\(/);
		expect(src).not.toMatch(/\balert\(/);
	});

	it('promotes with the same call, disables the entry while it runs, and opens the editor', () => {
		const src = prompts();
		expect(src).toContain('const created = await userSkillsApi.createUserSkill(body);');
		expect(src).toContain('goto(`/lq-ai/skills/${created.id}/edit?created=1`);');
		expect(src).toContain('disabled: busy === prompt.id,');
	});

	it('"Use in chat" stashes the text in session storage and opens the chats, as on main', () => {
		expect(prompts()).toContain(
			[
				'	function useInChat(text: string): void {',
				"		if (typeof window !== 'undefined' && window.sessionStorage) {",
				"			window.sessionStorage.setItem('lq-ai:composer-prefill', text);",
				'		}',
				"		void goto('/lq-ai/chats');",
				'	}'
			].join('\n')
		);
		expect(prompts()).toContain('onUseInChat={(p) => useInChat(p.prompt_text)}');
	});

	it('shows no empty line or count after a failed load, and keeps rows on a failed reload', () => {
		const src = prompts();
		expect(src).toContain("{:else if !loadError || prompts.length > 0}");
		expect(src).toContain('{#if prompts.length > 0 && !loadError}');
		// The list is replaced only on success.
		expect(src).toMatch(/try \{\s*prompts = await savedPromptsApi\.listSavedPrompts\(\);\s*\} catch/);
	});

	it('drops the stale page class and the in-page title', () => {
		const src = prompts();
		expect(src).not.toContain('lq-saved-prompts-page');
		expect(src).not.toMatch(/import SavedPromptsPanel/);
		expect(src).not.toMatch(/>\s*Saved prompts\s*</);
	});
});
