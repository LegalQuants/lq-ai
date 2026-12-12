/**
 * The tabular result's status row, export menu and selected-cell details
 * (board #20, interface-redesign P2.7). Server renders and pure logic: no
 * DOM environment exists in web/.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import TabularGrid from '$lib/lq-ai/components/TabularGrid.svelte';

import StatusRow from '../StatusRow.svelte';
import { cellSelector, selectedCellDetails } from '../page-helpers';
import { tabularExportEntries } from '$lib/lq-ai/components/TabularExportMenu.svelte';
import TabularCellDetails from '$lib/lq-ai/components/TabularCellDetails.svelte';
import TabularCell from '$lib/lq-ai/components/TabularCell.svelte';
import type { TabularCellResult, TabularExecution } from '$lib/lq-ai/types';

const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

function cell(over: Partial<TabularCellResult> = {}): TabularCellResult {
	return {
		value: 'Fees paid in the three months before the claim',
		citations: [
			{
				citation_id: 'c1',
				document_id: 'd2',
				chunk_id: 'k1',
				confidence: 'high',
				source_page: 4,
				source_text: 'Each Party’s total liability shall not exceed the fees paid.',
				source_offset_start: 5,
				source_offset_end: 26,
				verification_method: 'ensemble_strict'
			}
		],
		confidence: 'high',
		tier_used: 2,
		cost_usd: '0.0010',
		...over
	};
}

function execution(over: Partial<TabularExecution> = {}): TabularExecution {
	return {
		id: 'tex-1',
		user_id: 'u1',
		parent_execution_id: null,
		skill_name: null,
		status: 'completed',
		document_ids: ['d1', 'd2', 'd3'],
		document_names: ['A.txt', 'B.txt', 'C.txt'],
		columns: [
			{ name: 'Parties', query: 'Who are the parties?' },
			{ name: 'Liability cap', query: 'What is the cap on liability, if any?' }
		],
		results: {
			rows: [
				{ document_id: 'd2', document_name: 'B.txt', cells: { 'Liability cap': cell() } }
			]
		},
		cost_estimate_usd: '0.0600',
		cost_actual_usd: '0.0010',
		error_text: null,
		created_at: '2026-10-20T15:10:00Z',
		started_at: null,
		completed_at: null,
		...over
	};
}

function statusRow(exec: TabularExecution, extra: Record<string, unknown> = {}): string {
	return strip(
		render(StatusRow, {
			props: {
				execution: exec,
				docCount: exec.document_ids.length,
				colCount: exec.columns.length,
				onCancel: () => {},
				onRerun: () => {},
				onExport: () => {},
				...extra
			}
		}).body
	);
}

describe('result status row', () => {
	it('puts the status, the size in words, the cost with its estimate and the date in one row', () => {
		const html = statusRow(execution());
		expect(html).toMatch(/data-testid="lq-tabres-status"[^>]*>(<span[^>]*>Status: <\/span>)?Completed</);
		expect(html).toContain('3 documents × 2 columns');
		expect(html).toMatch(/data-testid="lq-tabres-cost"[^>]*>[\s\S]*reported extraction cost[\s\S]*\(est\. \$0\.06\)/);
		expect(html).toContain('data-testid="lq-tabres-date"');
	});

	it('offers Re-run and one Export menu on a completed run, and no Cancel', () => {
		const html = statusRow(execution());
		expect(html).toMatch(/data-testid="lq-tabres-rerun"[^>]*>Re-run as new execution</);
		expect(html).toMatch(/<button[^>]*data-testid="lq-tabres-export"[^>]*>[\s\S]*?Export/);
		expect(html).toContain('aria-haspopup="menu"');
		expect(html).not.toContain('lq-tabres-cancel');
	});

	it('offers Cancel and no Export or cost while the run is going', () => {
		for (const status of ['pending', 'running'] as const) {
			const html = statusRow(execution({ status }));
			expect(html).toMatch(/data-testid="lq-tabres-cancel"[^>]*>\s*Cancel\s*</);
			expect(html).not.toContain('lq-tabres-export');
			expect(html).not.toContain('lq-tabres-cost');
		}
		expect(statusRow(execution({ status: 'running' }), { cancelling: true })).toContain('Cancelling…');
	});

	it('marks Export aria-disabled (not disabled, so focus stays on it) while an export runs', () => {
		const html = statusRow(execution(), { exportingFormat: 'csv' });
		const trigger = html.match(/<button[^>]*data-testid="lq-tabres-export"[^>]*>/)?.[0] ?? '';
		expect(trigger).toContain('aria-disabled="true"');
		expect(trigger).not.toMatch(/\sdisabled(=|\s|>)/);
		expect(html).toContain('Exporting…');
		expect(statusRow(execution())).not.toContain('aria-disabled');
	});

	it('offers no Export and no cost on a failed or cancelled run', () => {
		for (const status of ['failed', 'cancelled'] as const) {
			const html = statusRow(execution({ status }));
			expect(html).not.toContain('lq-tabres-export');
			expect(html).not.toContain('lq-tabres-cost');
			expect(html).not.toContain('lq-tabres-cancel');
		}
	});

	it('names the status for screen readers and announces a change politely', () => {
		const html = statusRow(execution({ status: 'running' }));
		expect(html).toMatch(
			/<span[^>]*role="status"[^>]*aria-atomic="true"[^>]*data-testid="lq-tabres-status"[^>]*><span[^>]*>Status: <\/span>Running<\/span>/
		);
	});

	it('labels the date as the creation time, in a time element', () => {
		expect(statusRow(execution())).toMatch(
			/data-testid="lq-tabres-date"[^>]*>Created <time datetime="2026-10-20T15:10:00Z">/
		);
	});

	it('is handed the page’s export state', () => {
		const source = readFileSync(new URL('../+page.svelte', import.meta.url), 'utf8');
		const row = source.match(/<StatusRow[\s\S]*?\/>/)?.[0] ?? '';
		expect(row).toMatch(/\{exportingFormat\}/);
		expect(row).toMatch(/onExport=\{handleExport\}/);
	});

	it('styles a failed run’s error text as an error', () => {
		const source = readFileSync(new URL('../+page.svelte', import.meta.url), 'utf8');
		expect(source).toContain(
			"class:lq-tabres__banner-error--failed={execution.status === 'failed'}"
		);
		expect(source).toMatch(/\.lq-tabres__banner-error--failed \{[^}]*--lq-error-soft[^}]*--lq-error-border/);
	});
});

describe('export menu entries', () => {
	it('each entry exports its own format under main’s test id', () => {
		const calls: string[] = [];
		const entries = tabularExportEntries((f) => calls.push(f));
		expect(entries.map((e) => [e.format, e.testId])).toEqual([
			['xlsx', 'lq-tabres-export-xlsx'],
			['csv', 'lq-tabres-export-csv']
		]);
		entries[1].select();
		entries[0].select();
		expect(calls).toEqual(['csv', 'xlsx']);
	});
});

describe('returning focus to the selected cell', () => {
	it('finds the cell by its row and column, escaped', () => {
		const esc = (v: string) => v.replaceAll('"', '\\"');
		expect(cellSelector({ documentId: 'd"2', columnName: 'Cap "x"' }, esc)).toBe(
			'[data-testid="lq-tabgrid-row"][data-document-id="d\\"2"] [data-testid="lq-tabcell"][data-column-name="Cap \\"x\\""]'
		);
	});
});

describe('selected cell details', () => {
	const names = { d1: 'A.txt', d2: 'B.txt', d3: 'C.txt' };

	it('reads the row position, the column question and the cell from the latest execution', () => {
		const details = selectedCellDetails(execution(), names, {
			documentId: 'd2',
			columnName: 'Liability cap'
		});
		expect(details).toMatchObject({
			documentName: 'B.txt',
			columnName: 'Liability cap',
			rowNumber: 2,
			rowCount: 3,
			question: 'What is the cap on liability, if any?'
		});
		expect(details?.cell.value).toBe('Fees paid in the three months before the claim');
	});

	it('has nothing to show for a cell not yet computed or not in the grid', () => {
		expect(selectedCellDetails(execution(), names, { documentId: 'd1', columnName: 'Parties' })).toBeNull();
		expect(selectedCellDetails(execution(), names, { documentId: 'zz', columnName: 'Parties' })).toBeNull();
	});

	it('drops a blank question', () => {
		const exec = execution({ columns: [{ name: 'Liability cap', query: '  ' }] });
		expect(
			selectedCellDetails(exec, names, { documentId: 'd2', columnName: 'Liability cap' })?.question
		).toBeNull();
	});
});

function details(c: TabularCellResult, question: string | null = 'What is the cap?'): string {
	return strip(
		render(TabularCellDetails, {
			props: {
				documentName: 'B.txt',
				columnName: 'Liability cap',
				rowNumber: 2,
				rowCount: 3,
				question,
				cell: c
			}
		}).body
	);
}

describe('cell details in the sidebar', () => {
	it('shows the row, column, confidence, tier, value and question', () => {
		const html = details(cell());
		expect(html).toMatch(/<h3[^>]*>Liability cap<\/h3>/);
		expect(html).toMatch(/data-testid="lq-tabcm-row"[^>]*>2 of 3 · B\.txt</);
		expect(html).toContain('Tier 2');
		expect(html).toMatch(/data-testid="lq-tabcm-value"[^>]*>Fees paid/);
		expect(html).toMatch(/data-testid="lq-tabcm-question"[^>]*>What is the cap\?</);
	});

	it('keeps every citation with its page, highlighted span and details', () => {
		const html = details(cell());
		expect(html).toContain('data-testid="lq-tabcm-citations"');
		expect(html).toContain('Page 4');
		// Offsets count code points: 5..26 of the passage is the located span.
		const span = Array.from('Each Party’s total liability shall not exceed the fees paid.').slice(5, 26).join('');
		expect(html).toMatch(new RegExp(`<mark[^>]*>${span}</mark>`));
		expect(html).toContain('Citation details');
		expect(html).toMatch(/<dt[^>]*>Chunk<\/dt>\s*<dd[^>]*><code[^>]*>k1<\/code><\/dd>/);
		expect(html).toMatch(/<dt[^>]*>Citation<\/dt>\s*<dd[^>]*><code[^>]*>c1<\/code><\/dd>/);
		expect(html).toContain('ensemble strict');
	});

	it('says when a cell has no citation, and explains a failed cell', () => {
		expect(details(cell({ citations: [] }))).toContain('No citations were attached to this cell');
		const failed = details(cell({ confidence: 'failed', value: null, error: 'Timed out.' }));
		expect(failed).toContain('Extraction failed for this cell');
		expect(failed).toMatch(/data-testid="lq-tabcm-error"[^>]*>Timed out\.</);
		expect(failed).not.toContain('lq-tabcm-value');
	});

	it('leaves out the question when the column has none', () => {
		expect(details(cell(), null)).not.toContain('lq-tabcm-question');
	});
});

describe('the grid frame', () => {
	const grid = () =>
		strip(
			render(TabularGrid, {
				props: {
					// Every cell computed, so a wrong match would mark more than one.
					results: {
						rows: ['d1', 'd2', 'd3'].map((id) => ({
							document_id: id,
							document_name: id,
							cells: { Parties: cell(), 'Liability cap': cell() }
						}))
					},
					columns: execution().columns,
					documentIds: ['d1', 'd2', 'd3'],
					documentNameById: { d1: 'A.txt', d2: 'B.txt', d3: 'C.txt' },
					selected: { documentId: 'd2', columnName: 'Liability cap' }
				}
			}).body
		);

	it('scrolls inside a named region within a clipping frame', () => {
		expect(grid()).toMatch(
			/<div class="lq-tabgrid__frame[^"]*">\s*<div class="lq-tabgrid__scroll[^"]*" data-testid="lq-tabgrid" role="region" aria-label="Results grid">/
		);
	});

	it('marks exactly the selected cell', () => {
		expect(grid().match(/aria-current="true"/g)).toHaveLength(1);
	});

	it('sticks the corner heading to the top as well as the left', () => {
		const source = readFileSync(
			new URL('../../../../../lib/lq-ai/components/TabularGrid.svelte', import.meta.url),
			'utf8'
		);
		expect(source).toMatch(/class="lq-tabgrid__corner lq-tabgrid__sticky-col"/);
		expect(source).toMatch(/\.lq-tabgrid__corner \{[^}]*\btop: 0;/);
	});
});

describe('the selected cell in the grid', () => {
	const cellHtml = (selected: boolean, empty = false) =>
		strip(
			render(TabularCell, {
				props: { cell: empty ? undefined : cell(), documentName: 'B.txt', columnName: 'X', selected }
			}).body
		);

	it('marks the selected cell for assistive technology and for styling', () => {
		expect(cellHtml(true)).toMatch(/aria-current="true"/);
		expect(cellHtml(true)).toContain('data-selected="true"');
		expect(cellHtml(false)).not.toContain('aria-current');
	});

	it('never marks a cell that is not yet computed', () => {
		expect(cellHtml(true, true)).not.toContain('aria-current');
	});
});
