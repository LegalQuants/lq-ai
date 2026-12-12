<script lang="ts">
	/**
	 * The list of tabular reviews (board #18, interface-redesign P2.7) on the
	 * list pattern: LqTable with a shaded sentence-case header and the count
	 * beneath. Each row's link is its name, in the row's first cell; the row
	 * itself is not clickable (S2-3).
	 *
	 * The cost column keeps main's heading, "Reported sum / estimate", and its
	 * explanation: a completed run shows the reported extraction costs only,
	 * any other run its estimate. The date column is the run's creation time,
	 * so it keeps main's heading "Created".
	 */
	import { IconAlertTriangle, IconBan, IconCheck, IconClock, IconProgress } from '@tabler/icons-svelte';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import type { TabularExecutionSummary } from '$lib/lq-ai/types';
	import {
		formatCellCount,
		formatRunDate,
		formatTabularStatus,
		listCostDisplay,
		skillNameDisplay
	} from './page-helpers';

	export let executions: TabularExecutionSummary[];
</script>

<!-- 880px: the four fixed columns (490px plus padding) leave the name at
     least 10rem; on a narrower screen the frame scrolls sideways. -->
<LqTable caption="Tabular reviews" minWidth="880px" data-testid="lq-tabular-table">
	<LqTable.Head>
		<LqTable.Row>
			<LqTable.Th>Review</LqTable.Th>
			<LqTable.Th width="190px">Scope</LqTable.Th>
			<LqTable.Th
				width="80px"
				title="Recorded extraction costs only; unreported costs are excluded. Open a result for cost availability."
				>Reported sum / estimate</LqTable.Th
			>
			<LqTable.Th width="100px">Status</LqTable.Th>
			<LqTable.Th width="120px" align="end">Created</LqTable.Th>
		</LqTable.Row>
	</LqTable.Head>
	<LqTable.Body>
		{#each executions as row (row.id)}
			<LqTable.Row data-testid="lq-tabular-row" data-execution-id={row.id}>
				<LqTable.Th scope="row">
					<a
						class="lq-tabular-runs-link"
						href={`/lq-ai/tabular/${row.id}`}
						title={skillNameDisplay(row.skill_name)}
						data-testid="lq-tabular-row-link">{skillNameDisplay(row.skill_name)}</a
					>
				</LqTable.Th>
				<LqTable.Td class="lq-tabular-runs-muted"
					>{formatCellCount(row.document_count, row.column_count)}</LqTable.Td
				>
				<LqTable.Td class="lq-tabular-runs-muted">{listCostDisplay(row)}</LqTable.Td>
				<LqTable.Td>
					<span
						class="lq-tabular-runs-status"
						data-status={row.status}
						data-testid="lq-tabular-row-status"
					>
						{#if row.status === 'completed'}
							<IconCheck size={13} stroke={2.5} aria-hidden="true" />
						{:else if row.status === 'running'}
							<IconProgress size={13} stroke={2} aria-hidden="true" />
						{:else if row.status === 'pending'}
							<IconClock size={13} stroke={2} aria-hidden="true" />
						{:else if row.status === 'failed'}
							<IconAlertTriangle size={13} stroke={2} aria-hidden="true" />
						{:else}
							<IconBan size={13} stroke={2} aria-hidden="true" />
						{/if}
						{formatTabularStatus(row.status)}
					</span>
				</LqTable.Td>
				<LqTable.Td align="end" class="lq-tabular-runs-date">{formatRunDate(row.created_at)}</LqTable.Td>
			</LqTable.Row>
		{/each}
	</LqTable.Body>
</LqTable>
<LqListCount count={executions.length} noun="review" data-testid="lq-tabular-count" />

<style>
	/* At least 10rem wide; a long name stops after two lines with an ellipsis
	   (the full name is the link's title and stays in the accessible name). */
	.lq-tabular-runs-link {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		min-width: 10rem;
		color: var(--lq-text);
		font-size: 14.5px;
		font-weight: 600;
		line-height: 1.35;
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.lq-tabular-runs-link:hover {
		text-decoration: underline;
	}
	.lq-tabular-runs-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
		border-radius: var(--lq-radius-tile);
	}
	:global(.lq-tabular-runs-muted) {
		color: var(--lq-text-secondary);
	}
	:global(.lq-tabular-runs-date) {
		color: var(--lq-text-tertiary);
		white-space: nowrap;
	}
	.lq-tabular-runs-status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
	}
	.lq-tabular-runs-status[data-status='failed'] {
		color: var(--lq-error);
	}
	.lq-tabular-runs-status[data-status='cancelled'] {
		color: var(--lq-text-secondary);
	}
</style>
