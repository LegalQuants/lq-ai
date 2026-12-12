/**
 * Admin overview (board #50; C54, C26): one status line per area, worked out
 * from the same read-only requests each area's own page makes. Pure, so the
 * lines are testable without a page.
 *
 * Every line says only what is known. A request that failed gives "Could not
 * load …", never a guess and never a problem mark; a problem mark (red) is
 * shown only when the data says so.
 */
import type { Alias, ProviderKeyStatus, ToolProviderStatus } from '../api/admin';
import type { AuditLogEntry } from '../api/auditLog';
import type { IntakeBridgesList } from '../api/intakeBridges';
import type { AdminAreaId } from '../nav';

/** A request's outcome as the overview sees it. */
export type Outcome<T> = { state: 'loading' } | { state: 'ok'; value: T } | { state: 'failed' };

export const LOADING: Outcome<never> = { state: 'loading' };

/** Turn a settled promise into an outcome. */
export function outcomeOf<T>(settled: PromiseSettledResult<T>): Outcome<T> {
	return settled.status === 'fulfilled'
		? { state: 'ok', value: settled.value }
		: { state: 'failed' };
}

/**
 * Hand the outcome of one request to `set` as soon as that request settles,
 * independently of any other request. Never rejects.
 */
export function settle<T>(request: Promise<T>, set: (outcome: Outcome<T>) => void): Promise<void> {
	return request.then(
		(value) => set({ state: 'ok', value }),
		() => set({ state: 'failed' })
	);
}

/** One area's line: its text, and whether it reports a problem (red). */
export interface StatusLine {
	text: string;
	tone: 'neutral' | 'muted' | 'problem';
}

/**
 * Whether an alias's provider is ready, from the provider-key status the
 * Provider keys page shows. `configured` is the gateway's "the adapter was
 * built, so the provider is routable"; that page labels a row with neither a
 * key nor `configured` "Not set". With no status (the request failed, or the
 * provider has no row) the answer is unknown, never "not set".
 */
export type AliasKeyState = 'ready' | 'not-set' | 'unknown';

export function aliasKeyState(alias: Alias, keys: readonly ProviderKeyStatus[] | null): AliasKeyState {
	if (!keys) return 'unknown';
	const row = keys.find((k) => k.provider === alias.provider);
	if (!row) return 'unknown';
	return row.configured || Boolean(row.last4) ? 'ready' : 'not-set';
}

/**
 * The question Delete asks in an alias row's menu: word for word the confirm
 * dialog the Models page used before the menu (board #39, C29).
 */
export function aliasDeleteConfirmTitle(alias: Pick<Alias, 'name'>): string {
	return `Delete alias "${alias.name}"? This cannot be undone.`;
}

/** The aliases whose provider's key is not set, in list order. */
export function aliasesWithoutKey(
	aliases: readonly Alias[],
	keys: readonly ProviderKeyStatus[] | null
): Alias[] {
	return aliases.filter((a) => aliasKeyState(a, keys) === 'not-set');
}

function plural(n: number, one: string, many = one + 's'): string {
	return `${n} ${n === 1 ? one : many}`;
}

function failed(what: string): StatusLine {
	return { text: `Could not load ${what}`, tone: 'muted' };
}

function loading(): StatusLine {
	return { text: 'Loading…', tone: 'muted' };
}

export function formatAuditTime(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function auditLine(latest: Outcome<{ items: AuditLogEntry[] }>): StatusLine {
	if (latest.state === 'loading') return loading();
	if (latest.state === 'failed') return failed('the latest entry');
	const first = latest.value.items[0];
	return first
		? { text: `Last entry ${formatAuditTime(first.timestamp)}`, tone: 'neutral' }
		: { text: 'No entries yet', tone: 'neutral' };
}

export function modelsLine(
	aliases: Outcome<{ data: Alias[] }>,
	keys: Outcome<{ provider_keys: ProviderKeyStatus[] }>
): StatusLine {
	if (aliases.state === 'loading') return loading();
	if (aliases.state === 'failed') return failed('the aliases');
	const list = aliases.value.data;
	const count = plural(list.length, 'alias', 'aliases');
	if (keys.state === 'loading') return { text: count, tone: 'neutral' };
	if (keys.state === 'failed') return { text: `${count} · provider key status unknown`, tone: 'muted' };
	const missing = aliasesWithoutKey(list, keys.value.provider_keys);
	if (missing.length === 0) return { text: count, tone: 'neutral' };
	const names = missing.map((a) => a.name).join(', ');
	return {
		text:
			missing.length === 1
				? `${count} · the ${names} alias has no provider key set`
				: `${count} · ${missing.length} aliases have no provider key set (${names})`,
		tone: 'problem'
	};
}

export function providerKeysLine(keys: Outcome<{ provider_keys: ProviderKeyStatus[] }>): StatusLine {
	if (keys.state === 'loading') return loading();
	if (keys.state === 'failed') return failed('the provider keys');
	const rows = keys.value.provider_keys;
	if (rows.length === 0) return { text: 'No providers are configured on this gateway', tone: 'neutral' };
	const set = rows.filter((r) => r.configured || Boolean(r.last4));
	return {
		text: `${set.length} of ${plural(rows.length, 'provider')} configured`,
		tone: 'neutral'
	};
}

export function researchLine(sources: Outcome<{ tool_providers: ToolProviderStatus[] }>): StatusLine {
	if (sources.state === 'loading') return loading();
	if (sources.state === 'failed') return failed('the research sources');
	const rows = sources.value.tool_providers;
	if (rows.length === 0) return { text: 'No research sources on this gateway', tone: 'neutral' };
	const on = rows.filter((r) => r.enabled).length;
	return { text: `${on} of ${plural(rows.length, 'source')} enabled`, tone: 'neutral' };
}

export function intakeLine(list: Outcome<IntakeBridgesList>): StatusLine {
	if (list.state === 'loading') return loading();
	if (list.state === 'failed') return failed('the intake bridges');
	const slack = list.value.slack_workspaces.length;
	const teams = list.value.teams_tenants.length;
	if (slack === 0 && teams === 0)
		return { text: 'No Slack workspace or Teams tenant connected', tone: 'neutral' };
	return {
		text: `${plural(slack, 'Slack workspace')} and ${plural(teams, 'Teams tenant')} connected`,
		tone: 'neutral'
	};
}

/** Areas whose line is a description: the overview makes no request for them. */
export const STATIC_LINES: Partial<Record<AdminAreaId, string>> = {
	matters: 'Rosters, screens, sharing and ownership for each matter',
	'word-addin': 'Generate the manifest to sideload the Word add-in',
	'community-skills': 'Review and install skills from the community catalog',
	developer: 'API docs, a playground, role management and the skill reference policy'
};
