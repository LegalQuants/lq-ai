import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

import {
	FILTER_ALL,
	OUTCOME_FILTER_OPTIONS,
	RUN_POLL_MS,
	createRunLoader,
	type RunView,
	SEVERITY_FILTER_OPTIONS,
	confidencePercent,
	filterPositions,
	outcomeFilterFrom,
	outcomeLabel,
	positionMetaLine,
	positionName,
	positionPress,
	resultLoadProblem,
	selectedPositionId,
	runningNote,
	severityBars,
	severityFilterFrom,
	severityLabel,
	statusLabel
} from '../page-helpers';
import type { Playbook, PlaybookExecution, PlaybookPositionResult } from '$lib/lq-ai/types';

describe('severityLabel + outcomeLabel', () => {
	it('returns short human-readable labels', () => {
		expect(severityLabel('critical')).toBe('Critical');
		expect(severityLabel('high')).toBe('High');
		expect(outcomeLabel('matches_standard')).toBe('Matches standard');
		expect(outcomeLabel('matches_fallback')).toBe('Matches fallback');
		expect(outcomeLabel('deviates')).toBe('Deviates');
		expect(outcomeLabel('missing')).toBe('Missing');
	});
});

describe('severityBars (C28: severity as rising bars)', () => {
	it('fills one bar more for each step up, critical filling all four', () => {
		expect(severityBars('low')).toBe(1);
		expect(severityBars('medium')).toBe(2);
		expect(severityBars('high')).toBe(3);
		expect(severityBars('critical')).toBe(4);
	});
});

describe('the filters', () => {
	it('put "All" first, and "all" is no severity or verdict', () => {
		expect(SEVERITY_FILTER_OPTIONS[0]).toEqual({ value: FILTER_ALL, label: 'All' });
		expect(OUTCOME_FILTER_OPTIONS[0]).toEqual({ value: FILTER_ALL, label: 'All' });
		expect(SEVERITY_FILTER_OPTIONS.map((o) => o.value)).toEqual([
			'all',
			'critical',
			'high',
			'medium',
			'low'
		]);
		expect(OUTCOME_FILTER_OPTIONS.map((o) => o.label)).toEqual([
			'All',
			'Matches standard',
			'Matches fallback',
			'Deviates',
			'Missing'
		]);
		// No two options share a label.
		for (const opts of [SEVERITY_FILTER_OPTIONS, OUTCOME_FILTER_OPTIONS]) {
			expect(new Set(opts.map((o) => o.label)).size).toBe(opts.length);
		}
	});

	it('read an unknown value back as "all"', () => {
		expect(severityFilterFrom('high')).toBe('high');
		expect(severityFilterFrom('urgent')).toBe('all');
		expect(outcomeFilterFrom('missing')).toBe('missing');
		expect(outcomeFilterFrom('')).toBe('all');
	});
});

describe('filterPositions', () => {
	const base = {
		confidence: 0.9,
		matched_fallback_rank: null,
		cited_chunk_ids: [],
		matched_text: '',
		redline: null,
		justification: ''
	};
	const positions: PlaybookPositionResult[] = [
		{ ...base, position_id: '1', issue: 'A', severity_if_missing: 'critical', verdict: 'deviates' },
		{ ...base, position_id: '2', issue: 'B', severity_if_missing: 'low', verdict: 'matches_standard' },
		{ ...base, position_id: '3', issue: 'C', severity_if_missing: 'high', verdict: 'missing' }
	];

	it('returns all when filters are "all"', () => {
		expect(filterPositions(positions, 'all', 'all')).toHaveLength(3);
	});

	it('filters by severity', () => {
		expect(filterPositions(positions, 'critical', 'all').map((p) => p.position_id)).toEqual(['1']);
	});

	it('filters by outcome', () => {
		expect(filterPositions(positions, 'all', 'missing').map((p) => p.position_id)).toEqual(['3']);
	});

	it('filters by both', () => {
		expect(filterPositions(positions, 'high', 'missing').map((p) => p.position_id)).toEqual(['3']);
		expect(filterPositions(positions, 'critical', 'matches_standard')).toEqual([]);
	});
});

describe('status and running note', () => {
	it('says each status in plain words', () => {
		expect(statusLabel('pending')).toBe('Waiting to start');
		expect(statusLabel('running')).toBe('Running');
		expect(statusLabel('completed')).toBe('Completed');
		expect(statusLabel('error')).toBe('Failed');
	});

	it('claims to refresh only while the polling runs, in the status words', () => {
		expect(runningNote('running', false)).toBe('Running. Refreshing every 3 seconds…');
		expect(runningNote('pending', false)).toBe('Waiting to start. Refreshing every 3 seconds…');
		expect(runningNote('pending', true)).toMatch(/^Waiting to start\. /);
		const stopped = runningNote('running', true);
		expect(stopped).not.toContain('Refreshing every');
		expect(stopped).toContain('stopped checking');
	});
});

describe('the selected position', () => {
	const selection = (page: string, id: string) => ({
		page,
		value: { props: { position: { position_id: id } } as Record<string, unknown> }
	});

	it('counts only a selection made at this location', () => {
		expect(selectedPositionId(selection('/r/1', 'gov'), '/r/1')).toBe('gov');
		expect(selectedPositionId(selection('/r/2', 'gov'), '/r/1')).toBeNull();
		expect(selectedPositionId(null, '/r/1')).toBeNull();
		expect(
			selectedPositionId({ page: '/r/1', value: { props: { row: {} } } }, '/r/1')
		).toBeNull();
	});

	it('a second press on the open position closes its details; any other opens', () => {
		expect(positionPress('gov', 'gov')).toBe('close');
		expect(positionPress('gov', 'term')).toBe('open');
		expect(positionPress(null, 'gov')).toBe('open');
	});
});

describe('which request failed', () => {
	it('tells a failed first load, a failed name lookup and a failed poll apart', () => {
		expect(resultLoadProblem(null, true, true)).toBe('none');
		expect(resultLoadProblem('boom', false, false)).toBe('load');
		// The run loaded; the playbook (deleted since) did not: no "Couldn't refresh".
		expect(resultLoadProblem('playbook not found', true, false)).toBe('name');
		// The playbook is known, so the failure came from a later poll of the run.
		expect(resultLoadProblem('Upstream timeout', true, true)).toBe('refresh');
	});
});

describe('a position in its details', () => {
	it('is named by its issue, or its id when the issue is blank', () => {
		expect(positionName({ issue: ' Notice period ', position_id: 'p1' })).toBe('Notice period');
		expect(positionName({ issue: '  ', position_id: 'p1' })).toBe('p1');
	});

	it('gives severity, outcome and confidence on one line', () => {
		expect(
			positionMetaLine({ severity_if_missing: 'medium', verdict: 'deviates', confidence: 0.824 })
		).toBe('Medium severity · Deviates · 82% confidence');
		expect(confidencePercent(1)).toBe('100%');
	});
});

describe('createRunLoader', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	/** Requests answered by hand, so the order of the answers is the test's. */
	function setup() {
		const waiting = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
		const request = <T>(key: string) =>
			new Promise<T>((resolve, reject) =>
				waiting.set(key, { resolve: resolve as (v: unknown) => void, reject })
			);
		const getExecution = vi.fn((id: string) => request<PlaybookExecution>(id));
		const getPlaybook = vi.fn((id: string) => request<Playbook>(id));
		let view: RunView | undefined;
		const loader = createRunLoader({
			getExecution,
			getPlaybook,
			errorMessage: (err) => (err as Error).message,
			show: (next) => (view = next)
		});
		async function answer(key: string, value: unknown) {
			waiting.get(key)!.resolve(value);
			await vi.advanceTimersByTimeAsync(0);
		}
		async function fail(key: string) {
			waiting.get(key)!.reject(new Error('failed ' + key));
			await vi.advanceTimersByTimeAsync(0);
		}
		return { loader, getExecution, getPlaybook, answer, fail, view: () => view! };
	}

	const run = (id: string, status = 'completed') =>
		({ id, status, playbook_id: 'pb-' + id }) as PlaybookExecution;
	const book = (id: string) => ({ id, name: id }) as Playbook;

	it('empties the page for the next run, then shows that run and its playbook', async () => {
		const t = setup();
		t.loader.open('a');
		await t.answer('a', run('a'));
		await t.answer('pb-a', book('pb-a'));
		expect(t.view().execution?.id).toBe('a');

		expect(t.loader.open('b')).toBe(true);
		expect(t.view()).toEqual({ execution: null, playbook: null, loading: true, loadError: null });
		await t.answer('b', run('b'));
		await t.answer('pb-b', book('pb-b'));
		expect(t.view().execution?.id).toBe('b');
		expect(t.view().playbook?.id).toBe('pb-b');
		expect(t.view().loading).toBe(false);
	});

	it('does not reload the run already open', () => {
		const t = setup();
		t.loader.open('a');
		expect(t.loader.open('a')).toBe(false);
		expect(t.getExecution).toHaveBeenCalledTimes(1);
	});

	it.each(['answers', 'fails'])('ignores an earlier run that %s late', async (how) => {
		const t = setup();
		t.loader.open('a');
		t.loader.open('b');
		await t.answer('b', run('b'));
		await t.answer('pb-b', book('pb-b'));
		const shown = t.view();

		if (how === 'answers') await t.answer('a', run('a', 'running'));
		else await t.fail('a');
		expect(t.view()).toEqual(shown);
		await vi.advanceTimersByTimeAsync(RUN_POLL_MS * 2);
		expect(t.getExecution).toHaveBeenCalledTimes(2);
		expect(t.getPlaybook).toHaveBeenCalledTimes(1);
	});

	it("ignores an earlier run's late playbook", async () => {
		const t = setup();
		t.loader.open('a');
		await t.answer('a', run('a', 'running'));
		t.loader.open('b');
		await t.answer('pb-a', book('pb-a'));
		expect(t.view().playbook).toBeNull();
		expect(t.view().loading).toBe(true);
		await vi.advanceTimersByTimeAsync(RUN_POLL_MS);
		expect(t.getExecution).toHaveBeenCalledTimes(2);
	});

	it('polls an unfinished run until it is left', async () => {
		const t = setup();
		t.loader.open('a');
		await t.answer('a', run('a', 'running'));
		await t.answer('pb-a', book('pb-a'));
		await vi.advanceTimersByTimeAsync(RUN_POLL_MS);
		expect(t.getExecution).toHaveBeenCalledTimes(2);
		await t.answer('a', run('a', 'running'));
		t.loader.stop();
		await vi.advanceTimersByTimeAsync(RUN_POLL_MS * 2);
		expect(t.getExecution).toHaveBeenCalledTimes(2);
		expect(t.getPlaybook).toHaveBeenCalledTimes(1);
	});

	it.each(['completed', 'error'])('does not ask again for a run that is %s', async (status) => {
		const t = setup();
		t.loader.open('a');
		await t.answer('a', run('a', status));
		await t.answer('pb-a', book('pb-a'));
		await vi.advanceTimersByTimeAsync(RUN_POLL_MS * 2);
		expect(t.getExecution).toHaveBeenCalledTimes(1);
	});

	it('stops polling on a failed request and says why', async () => {
		const t = setup();
		t.loader.open('a');
		await t.fail('a');
		expect(t.view()).toMatchObject({ loading: false, loadError: 'failed a' });
		await vi.advanceTimersByTimeAsync(RUN_POLL_MS * 2);
		expect(t.getExecution).toHaveBeenCalledTimes(1);
	});

	it('is what the page calls whenever the id in the address changes', () => {
		const source = readFileSync(
			fileURLToPath(new URL('../+page.svelte', import.meta.url)),
			'utf8'
		);
		expect(source).toContain('$: if (mounted && executionId) openRun(executionId);');
		expect(source).toContain('if (!loader.open(id)) return;');
	});
});
