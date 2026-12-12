/**
 * The selected audit entry in the right sidebar (board #38, C19): every field
 * the api returns for the row, in full. The table keeps all nine of its
 * columns; this adds the parts the table shortens (ids, details) and the
 * ones it has no column for (user agent, request id, entry id).
 */
import type { AuditLogEntry } from '../api/auditLog';
import { formatAuditTime } from './overview';

export interface AuditEntryField {
	label: string;
	value: string;
	/** Identifiers and codes are set in the monospace face. */
	mono: boolean;
}

const NONE = '—';

/** The details object as indented JSON; an empty string when there is none. */
export function formatAuditDetails(details: Record<string, unknown> | null): string {
	if (!details) return '';
	try {
		return JSON.stringify(details, null, 2);
	} catch {
		return '';
	}
}

/** "project/6fcc…" in full, or the type alone when the entry names no resource id. */
export function auditResource(entry: Pick<AuditLogEntry, 'resource_type' | 'resource_id'>): string {
	return entry.resource_id ? `${entry.resource_type}/${entry.resource_id}` : entry.resource_type;
}

/** The privilege column's value: the basis when marked, "yes" when marked without one. */
export function auditPrivilege(entry: Pick<AuditLogEntry, 'privilege_marked' | 'privilege_basis'>): string {
	if (!entry.privilege_marked) return 'Not privileged';
	return entry.privilege_basis ? `Privileged · ${entry.privilege_basis}` : 'Privileged';
}

/** The fields under the entry's action and time, in the board's order, then the rest. */
export function auditEntryFields(entry: AuditLogEntry): AuditEntryField[] {
	return [
		{ label: 'User', value: entry.user_id ?? NONE, mono: true },
		{ label: 'Resource', value: auditResource(entry), mono: true },
		{ label: 'Privilege', value: auditPrivilege(entry), mono: false },
		{
			label: 'Routed tier',
			value: entry.routed_inference_tier == null ? NONE : String(entry.routed_inference_tier),
			mono: false
		},
		{ label: 'Provider', value: entry.routed_provider ?? NONE, mono: true },
		{ label: 'IP', value: entry.ip_address ?? NONE, mono: true },
		{ label: 'User agent', value: entry.user_agent ?? NONE, mono: true },
		{ label: 'Request ID', value: entry.request_id ?? NONE, mono: true },
		{ label: 'Entry ID', value: entry.id, mono: true }
	];
}

/** The line under the action: the full time, then the IP when there is one. */
export function auditEntrySubtitle(entry: Pick<AuditLogEntry, 'timestamp' | 'ip_address'>): string {
	const time = formatAuditTime(entry.timestamp);
	return entry.ip_address ? `${time} · ${entry.ip_address}` : time;
}

/**
 * The selected entry after the rows change: kept while its row is still
 * listed (with the row's current data), dropped once a reload or a filter
 * no longer lists it.
 */
export function keepSelectedEntry(rows: readonly AuditLogEntry[], selectedId: string | null): AuditLogEntry | null {
	if (!selectedId) return null;
	return rows.find((r) => r.id === selectedId) ?? null;
}
