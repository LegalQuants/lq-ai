import { describe, it, expect } from 'vitest';

import {
	FILTER_ALL,
	OUTCOME_FILTER_OPTIONS,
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
import type { PlaybookPositionResult } from '$lib/lq-ai/types';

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
