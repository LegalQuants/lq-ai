/**
 * Pure helpers for a playbook's result page (`/lq-ai/playbook-executions/[id]`;
 * board #17; C26, C28; interface-redesign P2.6), so vitest covers them without
 * a DOM.
 */
import type {
	PlaybookExecutionStatus,
	PlaybookPositionResult,
	PlaybookPositionVerdict,
	PositionSeverity
} from '../types';

export type SeverityFilter = 'all' | PositionSeverity;
export type OutcomeFilter = 'all' | PlaybookPositionVerdict;

/** The filters' "every value" choice; no severity or verdict is called this. */
export const FILTER_ALL = 'all';

export const SEVERITIES: readonly PositionSeverity[] = ['critical', 'high', 'medium', 'low'];
export const VERDICTS: readonly PlaybookPositionVerdict[] = [
	'matches_standard',
	'matches_fallback',
	'deviates',
	'missing'
];

export function severityLabel(s: PositionSeverity): string {
	return s.charAt(0).toUpperCase() + s.slice(1);
}

export function outcomeLabel(v: PlaybookPositionVerdict): string {
	switch (v) {
		case 'matches_standard':
			return 'Matches standard';
		case 'matches_fallback':
			return 'Matches fallback';
		case 'deviates':
			return 'Deviates';
		case 'missing':
			return 'Missing';
	}
}

/**
 * How many of the four rising bars a severity fills (C28: severity is drawn
 * as bars in ink, not in colour; the word beside them says it).
 */
export function severityBars(s: PositionSeverity): 1 | 2 | 3 | 4 {
	switch (s) {
		case 'critical':
			return 4;
		case 'high':
			return 3;
		case 'medium':
			return 2;
		case 'low':
			return 1;
	}
}

export const SEVERITY_FILTER_OPTIONS: { value: SeverityFilter; label: string }[] = [
	{ value: FILTER_ALL, label: 'All' },
	...SEVERITIES.map((s) => ({ value: s, label: severityLabel(s) }))
];

export const OUTCOME_FILTER_OPTIONS: { value: OutcomeFilter; label: string }[] = [
	{ value: FILTER_ALL, label: 'All' },
	...VERDICTS.map((v) => ({ value: v, label: outcomeLabel(v) }))
];

/** A filter value from the dropdown, or "all" for anything it does not know. */
export function severityFilterFrom(value: string): SeverityFilter {
	return (SEVERITIES as readonly string[]).includes(value) ? (value as PositionSeverity) : 'all';
}

export function outcomeFilterFrom(value: string): OutcomeFilter {
	return (VERDICTS as readonly string[]).includes(value)
		? (value as PlaybookPositionVerdict)
		: 'all';
}

export function filterPositions(
	positions: PlaybookPositionResult[],
	severity: SeverityFilter,
	outcome: OutcomeFilter
): PlaybookPositionResult[] {
	return positions.filter((p) => {
		if (severity !== 'all' && p.severity_if_missing !== severity) return false;
		if (outcome !== 'all' && p.verdict !== outcome) return false;
		return true;
	});
}

/**
 * The status word on the result page. The raw status stays in the page's
 * `data-status`; the word is plain English.
 */
export function statusLabel(status: PlaybookExecutionStatus): string {
	switch (status) {
		case 'pending':
			return 'Waiting to start';
		case 'running':
			return 'Running';
		case 'completed':
			return 'Completed';
		case 'error':
			return 'Failed';
	}
}

/**
 * What the running note says. The page checks every 3 seconds until the run
 * finishes; a failed check stops it (the poll is not rescheduled), so while
 * `refreshFailed` it must not claim to be refreshing.
 */
export function runningNote(status: 'pending' | 'running', refreshFailed: boolean): string {
	// The same words as the status above it ("Waiting to start", "Running").
	if (refreshFailed) {
		return `${statusLabel(status)}. This page has stopped checking for updates; reload it to check again.`;
	}
	return `${statusLabel(status)}. Refreshing every 3 seconds…`;
}

/**
 * What a failed request means on the result page. The page's one `loadError`
 * is set by either request in `loadOnce` (the polling code, unchanged):
 *
 * - `'load'`: nothing loaded yet; the page shows the error in its place.
 * - `'name'`: the run loaded but the playbook's name lookup failed (the api
 *   answers 404 for a playbook deleted since the run). The run is shown as it
 *   is, under the fallback title; nothing claims a refresh failed. The page
 *   fetches the playbook only until it has it, and polls again only after
 *   that lookup, so "the run is here, the playbook is not" means this case.
 * - `'refresh'`: a later poll of the run failed (the playbook is known), so
 *   what is shown may be out of date and the polling has stopped.
 */
export type ResultLoadProblem = 'none' | 'load' | 'name' | 'refresh';

export function resultLoadProblem(
	loadError: string | null,
	hasExecution: boolean,
	hasPlaybook: boolean
): ResultLoadProblem {
	if (loadError === null) return 'none';
	if (!hasExecution) return 'load';
	return hasPlaybook ? 'refresh' : 'name';
}

/**
 * The position whose details the right sidebar shows on this page, from the
 * shell's selection: only a selection made at this location (`page`) counts;
 * one left from another page or address is none.
 */
export function selectedPositionId(
	selected: { page: string; value: { props: Record<string, unknown> } } | null,
	location: string
): string | null {
	if (!selected || selected.page !== location) return null;
	const position = selected.value.props.position as { position_id?: unknown } | undefined;
	return typeof position?.position_id === 'string' ? position.position_id : null;
}

/** Pressing a position: open its details, or close them when they are the ones shown. */
export function positionPress(selectedId: string | null, pressedId: string): 'open' | 'close' {
	return selectedId === pressedId ? 'close' : 'open';
}

/** The name a position goes by: its issue, or its id when the issue is blank. */
export function positionName(p: Pick<PlaybookPositionResult, 'issue' | 'position_id'>): string {
	return p.issue.trim() || p.position_id;
}

/** "Medium severity · Deviates · 82% confidence", under the position's name in its details. */
export function positionMetaLine(
	p: Pick<PlaybookPositionResult, 'severity_if_missing' | 'verdict' | 'confidence'>
): string {
	return `${severityLabel(p.severity_if_missing)} severity · ${outcomeLabel(p.verdict)} · ${confidencePercent(p.confidence)} confidence`;
}

/** Confidence as a whole percentage, as before ("82%"). */
export function confidencePercent(confidence: number): string {
	return `${(confidence * 100).toFixed(0)}%`;
}
