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

	it('says what Apply does on the page', () => {
		expect(list()).toMatch(/data-testid="lq-playbooks-apply-explained"\s*>\{APPLY_EXPLAINED\}<\/LqText/);
	});

	it('hands the list, the search and the load state to PlaybookList (tested by render)', () => {
		expect(list()).toMatch(
			/<PlaybookList\s+\{playbooks\}\s+\{query\}\s+\{loading\}\s+\{listError\}[\s\S]*?onApply=\{openExecute\}/
		);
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

	it('reads the selection and the second press through the tested helpers', () => {
		const src = result();
		expect(src).toContain('$: selectedId = selectedPositionId($rightSidebarSelected, location);');
		expect(src).toMatch(
			/if \(positionPress\(selectedId, position\.position_id\) === 'close'\) \{\s*returnFocusId = null;\s*pageShell\.clearSelection\(\);\s*return;/
		);
	});
});

describe('the Saved prompts page', () => {
	// What each action does is tested on savedPromptsFlow.ts; these pin that the
	// page passes the real calls and applies what the flows return.
	it('passes the old calls to the flows', () => {
		const src = prompts();
		for (const line of [
			'list: () => savedPromptsApi.listSavedPrompts(),',
			'create: (body) => savedPromptsApi.createSavedPrompt(body),',
			'update: (id, body) => savedPromptsApi.updateSavedPrompt(id, body),',
			'await savedPromptsApi.deleteSavedPrompt(id);',
			'promote: (body) => userSkillsApi.createUserSkill(body)'
		]) {
			expect(src).toContain(line);
		}
	});

	it('applies each flow: reload, errors, the form closing, focus and navigation', () => {
		const src = prompts();
		expect(src).toMatch(
			/const out = await savePrompt\(deps, editing\);[\s\S]*?applyReload\(out\.reload\);\s*if \(out\.close\) \{\s*editing = null;/
		);
		expect(src).toMatch(
			/const out = await deletePrompt\(deps, prompt\);[\s\S]*?deleteError = out\.deleteError;\s*applyReload\(out\.reload\);\s*\/\/[^\n]*\n\s*await focusAfter\(out\.focus\);\s*\}/
		);
		expect(src).toMatch(
			/const out = await promotePrompt\(deps, prompt\);[\s\S]*?promoteError = out\.promoteError;[\s\S]*?if \(out\.goto\) await goto\(out\.goto\);\s*else await focusAfter\(out\.focus\);/
		);
		// A failed reload keeps the rows: only a list replaces them.
		expect(src).toMatch(/loadError = reload\.loadError;\s*if \(reload\.prompts\) prompts = reload\.prompts;/);
	});

	it('guards Save and Promote against a second press while they run', () => {
		const src = prompts();
		expect(src).toMatch(/if \(!saving\) void save\(\);/);
		expect(src).toContain('if (promoting !== null || !alive) return;');
		expect(src).toContain('disabled: busy !== null || removing,');
		expect(src).toContain('busyId={promoting}');
	});

	it('deletes only from the confirmed menu entry, with the old question, and no browser dialog', () => {
		const src = prompts();
		expect(src).toMatch(
			/id: 'delete',\s*label: 'Delete',\s*disabled: removing,\s*destructive: true,\s*confirmTitle: deleteConfirmTitle\(prompt\),\s*confirmLabel: 'Delete',\s*onSelect: \(\) => void remove\(prompt\)/
		);
		expect(src).not.toMatch(/\bconfirm\(/);
		expect(src).not.toMatch(/\balert\(/);
	});

	it('names where Promote and Export send their result', () => {
		const src = prompts();
		expect(src).toContain('label: PROMOTE_LABEL,');
		expect(src).toContain('label: EXPORT_LABEL,');
	});

	// What "Use in chat" does is tested on savedPrompts/useInChat.ts (savedPromptsUseInChat.test.ts);
	// MattersChatsPages.test.ts pins the real steps. These pin that the page wires them up.
	it('"Use in chat" runs through the page\'s controller, which stops when the page goes', () => {
		const src = prompts();
		expect(src).toMatch(/const use = createUseInChat\(\{\s*steps: \(text\) => \(\{/);
		expect(src).toContain('use.destroy();');
		expect(src).toContain('onUseInChat={(p) => void useInChat(p)}');
		expect(src).toContain('$: useBusy = useInChatBusy($useState, $runningStarts);');
		expect(src).toMatch(/useBusyId=\{\$useState\.pendingId\}\s*useLocked=\{useBusy\}/);
		expect(src).toMatch(
			/data-testid="lq-ai-saved-prompt-insert-\$\{CSS\.escape\(promptId\)\}"\]`\)\s*\?\.focus\(\)/
		);
		expect(src).toMatch(
			/useError=\{\$useState\.error\}\s*useStranded=\{\$useState\.stranded\?\.chat \?\? null\}/
		);
		expect(src).not.toContain("goto('/lq-ai/chats')");
		expect(src).not.toContain('sessionStorage');
	});

	it('shows no empty line or count after a failed load, and one alert at a time', () => {
		const src = prompts();
		expect(src).toContain('{:else if !loadError || prompts.length > 0}');
		expect(src).toContain('{#if prompts.length > 0 && !loadError}');
		expect(src).toMatch(/<SavedPromptsAlerts\s+\{loadError\}\s+\{deleteError\}\s+\{promoteError\}/);
		expect(src).toContain("role={loadError || deleteError || promoteError || $useState.error ? 'status' : 'alert'}");
	});

	it('drops the stale page class and the in-page title', () => {
		const src = prompts();
		expect(src).not.toContain('lq-saved-prompts-page');
		expect(src).not.toMatch(/import SavedPromptsPanel/);
		expect(src).not.toMatch(/>\s*Saved prompts\s*</);
	});
});
