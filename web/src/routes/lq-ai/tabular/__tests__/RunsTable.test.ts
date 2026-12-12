/**
 * Server render of the tabular list (board #18, interface-redesign P2.7).
 * No DOM environment exists in web/, so this checks the markup.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import RunsTable from '../RunsTable.svelte';
import type { TabularExecutionSummary } from '$lib/lq-ai/types';

function summary(over: Partial<TabularExecutionSummary> = {}): TabularExecutionSummary {
	return {
		id: 'tex-1',
		user_id: 'u1',
		parent_execution_id: null,
		skill_name: null,
		status: 'completed',
		document_count: 3,
		column_count: 4,
		cost_estimate_usd: '0.0600',
		cost_actual_usd: '0.0000',
		created_at: '2026-10-20T15:10:00Z',
		completed_at: '2026-10-20T15:12:00Z',
		...over
	};
}

function markup(executions: TabularExecutionSummary[]): string {
	// Without Svelte's hydration markers, so the patterns read as plain HTML.
	return render(RunsTable, { props: { executions } }).body.replace(/<!--[\s\S]*?-->/g, '');
}

describe('tabular list table', () => {
	it('links each row by its name in the first cell; the row itself is not a link', () => {
		const html = markup([summary(), summary({ id: 'tex-2', skill_name: 'contract-snapshot' })]);
		const rows = html.match(/<tr[^>]*data-testid="lq-tabular-row"[^>]*>/g) ?? [];
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row).not.toMatch(/role="link"|tabindex/);
		}
		expect(html).toMatch(
			/<th[^>]*scope="row"[^>]*>\s*<a[^>]*href="\/lq-ai\/tabular\/tex-1"[^>]*>Ad-hoc columns<\/a>/
		);
		expect(html).toContain('href="/lq-ai/tabular/tex-2"');
		expect(html).toContain('>contract-snapshot</a>');
	});

	it('heads the columns in sentence case and keeps the cost caveat', () => {
		const html = markup([summary()]);
		for (const heading of ['Review', 'Scope', 'Reported sum / estimate', 'Status', 'Created']) {
			expect(html).toMatch(new RegExp(`<th[^>]*scope="col"[^>]*>\\s*${heading.replace('/', '\\/')}`));
		}
		expect(html).toContain('title="Recorded extraction costs only; unreported costs are excluded.');
	});

	it('shows the scope in words, the cost and the status', () => {
		const html = markup([
			summary(),
			summary({ id: 'tex-2', status: 'running', cost_actual_usd: null, cost_estimate_usd: '1.2000' })
		]);
		expect(html).toContain('3 documents × 4 columns = 12 cells');
		expect(html).toContain('$0.00');
		expect(html).toContain('$1.20');
		expect(html).toMatch(/data-status="completed"[^>]*data-testid="lq-tabular-row-status"[^>]*>[\s\S]*?Completed/);
		expect(html).toMatch(/data-status="running"[^>]*data-testid="lq-tabular-row-status"[^>]*>[\s\S]*?Running/);
	});

	it('keeps a long name available in full on its link (the cell clamps it to two lines)', () => {
		const name = 'a-very-long-table-skill-name-that-goes-on-and-on-for-a-while';
		expect(markup([summary({ skill_name: name })])).toMatch(
			new RegExp(`<a[^>]*title="${name}"[^>]*data-testid="lq-tabular-row-link"[^>]*>${name}</a>`)
		);
	});

	it('names the table and counts the reviews beneath it', () => {
		expect(markup([summary()])).toMatch(/<caption[^>]*>Tabular reviews<\/caption>/);
		expect(markup([summary()])).toMatch(/role="status"[^>]*>1 review<\/p>/);
		expect(markup([summary(), summary({ id: 'tex-2' })])).toMatch(/>2 reviews<\/p>/);
	});

	it('draws status icons as hidden Tabler line icons, not symbol characters', () => {
		const html = markup([summary()]);
		expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*class="[^"]*tabler-icon-check/);
		expect(html).not.toMatch(/[✓✔]/);
	});
});
