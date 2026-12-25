import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';

import type { AuditLogEntry } from '../../api/auditLog';
import AuditEntryPanel from '../../components/AuditEntryPanel.svelte';
import { count, functionBody, scriptOf } from './source';
import {
	auditEntryFields,
	auditEntrySubtitle,
	auditPrivilege,
	auditResource,
	formatAuditDetails,
	keepSelectedEntry
} from '../auditEntry';

const ENTRY: AuditLogEntry = {
	id: 'entry-0001-full-id',
	timestamp: '2026-10-20T23:20:39Z',
	user_id: 'b6dc72dd-1111-2222-3333-444455556666',
	action: 'project.knowledge_base_attached',
	resource_type: 'project',
	resource_id: '6fcc837d-aaaa-bbbb-cccc-ddddeeeeffff',
	privilege_marked: true,
	privilege_basis: 'attorney_client',
	routed_inference_tier: 3,
	routed_provider: 'anthropic-zdr',
	ip_address: '172.25.0.1',
	user_agent: 'Mozilla/5.0 (fixture)',
	request_id: 'req-123',
	details: { knowledge_base_id: 'd69c6680-0000', note: 'a <b> & "c"' }
};

describe('the audit entry fields', () => {
	it('shows every field the api returns, ids in full', () => {
		const values = auditEntryFields(ENTRY).map((f) => `${f.label}=${f.value}`);
		expect(values).toEqual([
			`User=${ENTRY.user_id}`,
			`Resource=project/${ENTRY.resource_id}`,
			'Privilege=Privileged · attorney_client',
			'Routed tier=3',
			'Provider=anthropic-zdr',
			'IP=172.25.0.1',
			'User agent=Mozilla/5.0 (fixture)',
			'Request ID=req-123',
			'Entry ID=entry-0001-full-id'
		]);
	});

	it('says what is absent with a dash, never leaves a field out', () => {
		const bare: AuditLogEntry = {
			...ENTRY,
			user_id: null,
			resource_id: null,
			privilege_marked: false,
			privilege_basis: null,
			routed_inference_tier: null,
			routed_provider: null,
			ip_address: null,
			user_agent: null,
			request_id: null,
			details: null
		};
		const fields = auditEntryFields(bare);
		expect(fields).toHaveLength(9);
		expect(fields.find((f) => f.label === 'User')?.value).toBe('—');
		expect(fields.find((f) => f.label === 'Resource')?.value).toBe('project');
		expect(fields.find((f) => f.label === 'Privilege')?.value).toBe('Not privileged');
		expect(auditPrivilege({ privilege_marked: true, privilege_basis: null })).toBe('Privileged');
		expect(auditResource({ resource_type: 'user', resource_id: 'u1' })).toBe('user/u1');
		expect(formatAuditDetails(null)).toBe('');
		expect(auditEntrySubtitle({ ...bare })).not.toContain('·');
	});

	it('prints the details in full as indented JSON', () => {
		expect(formatAuditDetails(ENTRY.details)).toBe(JSON.stringify(ENTRY.details, null, 2));
		expect(auditEntrySubtitle(ENTRY)).toMatch(/ · 172\.25\.0\.1$/);
	});

	it('keeps the selection only while its row is listed', () => {
		const other = { ...ENTRY, id: 'other' };
		expect(keepSelectedEntry([other, ENTRY], ENTRY.id)).toBe(ENTRY);
		expect(keepSelectedEntry([other], ENTRY.id)).toBeNull();
		expect(keepSelectedEntry([ENTRY], null)).toBeNull();
	});
});

describe('AuditEntryPanel (server render)', () => {
	it('renders the action, the time line, the privilege mark, every field and the details', () => {
		const body = render(AuditEntryPanel, { props: { entry: ENTRY } }).body;
		expect(body).toContain('project.knowledge_base_attached');
		expect(body).toContain('Privilege-marked entry');
		for (const field of auditEntryFields(ENTRY)) {
			expect(body).toMatch(new RegExp(`<dt[^>]*>${field.label}</dt>`));
		}
		expect(body).toContain(ENTRY.resource_id);
		// Escaped, not interpreted.
		expect(body).toContain('a &lt;b> &amp; \\"c\\"');
		expect(body).not.toContain('<b>');
		expect(body).not.toMatch(/<h1\b/);
	});

	it('prints hostile strings in every field as text, never as markup', () => {
		const H = '<img src=x onerror="window.__pwned=1">';
		const hostile: AuditLogEntry = {
			id: 'id' + H,
			timestamp: '2026-10-20T23:20:39Z',
			user_id: 'user' + H,
			action: 'action' + H,
			resource_type: 'type' + H,
			resource_id: 'res' + H,
			privilege_marked: true,
			privilege_basis: 'basis' + H,
			routed_inference_tier: 3,
			routed_provider: 'prov' + H,
			ip_address: '10.0.0.1' + H,
			user_agent: 'UA <script>window.__pwned=2</script>',
			request_id: 'req' + H,
			details: { html: H, nested: { s: '</pre><b>x</b>' } }
		};
		const body = render(AuditEntryPanel, { props: { entry: hostile } }).body;
		expect(body).not.toContain('<img');
		expect(body).not.toContain('<script');
		expect(body).not.toContain('</pre><b>');
		// Every field's hostile part is there, escaped: action, subtitle, nine fields, details.
		expect(count(body, '&lt;img src=x onerror=')).toBe(11);
		expect(body).toContain('UA &lt;script>window.__pwned=2&lt;/script>');
	});

	it('leaves the privilege mark out of an unmarked entry', () => {
		const body = render(AuditEntryPanel, {
			props: { entry: { ...ENTRY, privilege_marked: false } }
		}).body;
		expect(body).not.toContain('Privilege-marked entry');
	});
});

describe('the audit log page (source)', () => {
	const source = readFileSync(
		resolve(__dirname, '../../../../routes/lq-ai/admin/audit-log/+page.svelte'),
		'utf8'
	);

	it('loads only through the admin guard (guardThen, unit-tested in gates.test.ts)', () => {
		const script = scriptOf(source);
		expect(script).toMatch(
			/onMount\(\(\) => guardThen\(\$auth\.user, goto, '\/lq-ai\/admin\/audit-log', \(\) => load\(true\)\)\);/
		);
		expect(count(script, 'onMount(')).toBe(1);
		expect(script).not.toMatch(/is_admin|\$auth\.user\./);
		// The one request, inside load(); load runs from the guard or from the person's own filter actions.
		expect(count(script, 'auditLogApi.listAuditLog(')).toBe(1);
		expect(functionBody(script, 'async function load(')).toContain('auditLogApi.listAuditLog(');
		expect(count(script, 'load(true)')).toBe(2);
	});

	it('keeps all nine columns and the Until filter', () => {
		const heads = [...source.matchAll(/<LqText as="th"[^>]*>([^<]+)<\/LqText>/g)].map((m) => m[1]);
		expect(heads).toEqual(['Timestamp', 'Action', 'User', 'Resource', 'Priv', 'Tier', 'Provider', 'IP', 'Details']);
		expect(source).toContain('data-testid="lq-ai-audit-filter-until"');
	});

	it('opens the entry from a button in the row, marked pressed and current', () => {
		expect(source).toMatch(/aria-pressed=\{selectedId === r\.id\}/);
		expect(source).toMatch(/aria-current=\{selectedId === r\.id \? 'true' : undefined\}/);
		expect(source).toMatch(/on:click=\{\(\) => void toggleEntry\(r\)\}/);
		expect(source).toMatch(/label: 'Audit entry',\s*component: AuditEntryPanel/);
	});

	it('moves focus into the entry and back to its row', () => {
		expect(source).toMatch(/pageShell\.select\(location, entryPanel\(entry\)\);\s*returnFocusId = entry\.id;(\s*\/\/[^\n]*)*\s*await tick\(\);\s*focusRightSidebar\(\);/);
		expect(source).toMatch(/rowButton\(id\)\?\.focus\(\)/);
	});

	it('drops a selection the rows no longer list', () => {
		expect(source).toMatch(/\$: refreshSelection\(rows\);/);
		expect(source).toMatch(/if \(kept\) pageShell\.refreshSelection\(location, entryPanel\(kept\)\);\s*else dropSelection\(\);/);
	});
});
