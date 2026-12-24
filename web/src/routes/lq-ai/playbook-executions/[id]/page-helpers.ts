/**
 * Helpers for this result page. The pure ones live in
 * `$lib/lq-ai/playbooks/playbookResult` so the position details in the right
 * sidebar can share them (P2.6); the loader of the run on screen is here.
 */
import type { Playbook, PlaybookExecution } from '$lib/lq-ai/types';

export * from '$lib/lq-ai/playbooks/playbookResult';

export interface RunView {
	execution: PlaybookExecution | null;
	playbook: Playbook | null;
	loading: boolean;
	loadError: string | null;
}

export interface RunLoaderDeps {
	getExecution: (id: string) => Promise<PlaybookExecution>;
	getPlaybook: (id: string) => Promise<Playbook>;
	errorMessage: (err: unknown) => string;
	/** Draw what is now known about the open run. */
	show: (view: RunView) => void;
}

export const RUN_POLL_MS = 3000;

/**
 * Loads one run (and its playbook once, for the name), again every
 * RUN_POLL_MS until it is `completed` or `error`; a failed request stops the
 * polling. SvelteKit keeps the page component when only the id changes, so
 * opening another run starts from empty, and nothing still on its way for an
 * earlier run is shown or polled again.
 */
export function createRunLoader(deps: RunLoaderDeps) {
	let token = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let openId: string | null = null;
	let view: RunView = { execution: null, playbook: null, loading: true, loadError: null };

	function show(patch: Partial<RunView>): void {
		view = { ...view, ...patch };
		deps.show(view);
	}

	async function load(id: string, own: number): Promise<void> {
		show({ loadError: null });
		try {
			const execution = await deps.getExecution(id);
			if (own !== token) return;
			show({ execution });
			if (view.playbook === null) {
				const playbook = await deps.getPlaybook(execution.playbook_id);
				if (own !== token) return;
				show({ playbook });
			}
			if (execution.status !== 'completed' && execution.status !== 'error') {
				timer = setTimeout(() => load(id, own), RUN_POLL_MS);
			}
		} catch (err) {
			if (own === token) show({ loadError: deps.errorMessage(err) });
		} finally {
			if (own === token) show({ loading: false });
		}
	}

	/** Stop polling and drop whatever is in flight (also on leaving the page). */
	function stop(): void {
		token += 1;
		if (timer) clearTimeout(timer);
		timer = null;
	}

	/** Show the run `id`; false when it is the one already open. */
	function open(id: string): boolean {
		if (id === openId) return false;
		stop();
		openId = id;
		show({ execution: null, playbook: null, loading: true, loadError: null });
		void load(id, token);
		return true;
	}

	return { open, stop };
}
