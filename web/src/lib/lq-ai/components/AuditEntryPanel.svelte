<script lang="ts">
	/**
	 * The selected audit entry in the right sidebar of the audit log (board
	 * #38; C19). Read only: every field the api returned for the row, in full
	 * (`../admin/auditEntry.ts`). The sidebar's own heading ("Audit entry") and
	 * close button frame it.
	 */
	import { IconLock } from '@tabler/icons-svelte';
	import type { AuditLogEntry } from '../api/auditLog';
	import { auditEntryFields, auditEntrySubtitle, formatAuditDetails } from '../admin/auditEntry';

	export let entry: AuditLogEntry;

	$: fields = auditEntryFields(entry);
	$: details = formatAuditDetails(entry.details);
</script>

<div class="lq-audit-entry" data-testid="lq-ai-audit-entry">
	<h3 class="lq-audit-entry-action">{entry.action}</h3>
	<p class="lq-audit-entry-sub" data-testid="lq-ai-audit-entry-sub">{auditEntrySubtitle(entry)}</p>
	{#if entry.privilege_marked}
		<p class="lq-audit-entry-privileged">
			<IconLock size={12} stroke={2} aria-hidden="true" />
			Privilege-marked entry
		</p>
	{/if}
	<dl class="lq-audit-entry-fields">
		{#each fields as field (field.label)}
			<div class="lq-audit-entry-field">
				<dt>{field.label}</dt>
				<dd class:lq-audit-entry-mono={field.mono}>{field.value}</dd>
			</div>
		{/each}
		<div class="lq-audit-entry-field lq-audit-entry-details">
			<dt>Details</dt>
			<dd>
				{#if details}
					<pre data-testid="lq-ai-audit-entry-details">{details}</pre>
				{:else}
					—
				{/if}
			</dd>
		</div>
	</dl>
</div>

<style>
	/* The inset the other sidebar panels use (SkillDetailsPanel: 16 px top, 20 px sides and foot). */
	.lq-audit-entry {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
		padding: var(--lq-space-4) var(--lq-space-5) var(--lq-space-5);
		min-width: 0;
		color: var(--lq-text);
	}
	.lq-audit-entry-action {
		margin: 0;
		font-family: var(--lq-font-mono);
		font-size: 14px;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.lq-audit-entry-sub {
		margin: 0;
		font-size: 12.5px;
		color: var(--lq-text-secondary);
		overflow-wrap: anywhere;
	}
	.lq-audit-entry-privileged {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		align-self: flex-start;
		margin: 0;
		padding: 2px 8px;
		border: 1px solid var(--lq-governance-border);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-governance-soft);
		color: var(--lq-governance);
		font-size: 12px;
	}
	.lq-audit-entry-fields {
		margin: var(--lq-space-2) 0 0;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}
	.lq-audit-entry-field {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr);
		gap: var(--lq-space-2);
		font-size: 13px;
	}
	.lq-audit-entry-field dt {
		color: var(--lq-text-secondary);
	}
	.lq-audit-entry-field dd {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.lq-audit-entry-mono {
		font-family: var(--lq-font-mono);
		font-size: 12.5px;
	}
	.lq-audit-entry-details {
		grid-template-columns: minmax(0, 1fr);
	}
	.lq-audit-entry-details pre {
		margin: var(--lq-space-1) 0 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-inset);
		font-size: 12px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
</style>
