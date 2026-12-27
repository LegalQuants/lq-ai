import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import ReceiptsList, {
	collapseTurnSkills,
	formatTimestamp,
	eventDescription,
	filterEvents,
	ALL_KINDS,
	KIND_ICONS,
	KIND_LABELS,
	KIND_DESCRIPTION
} from '../components/ReceiptsList.svelte';
import type { ReceiptEvent, ReceiptEventKind } from '../api/receipts';
import {
	IconBrain,
	IconFileText,
	IconPaperclip,
	IconShield,
	IconTool,
	IconUser
} from '@tabler/icons-svelte';

describe('ReceiptsList helpers', () => {
	it('formatTimestamp returns HH:MM:SS', () => {
		expect(formatTimestamp('2026-05-12T10:14:00Z')).toMatch(/^\d\d:\d\d:\d\d$/);
	});

	it('eventDescription renders per-kind summaries', () => {
		expect(
			eventDescription({
				ts: 't',
				kind: 'inference',
				detail: { provider: 'anthropic', model: 'claude-opus-4-7', tier: 3 }
			})
		).toContain('anthropic');

		expect(
			eventDescription({
				ts: 't',
				kind: 'skill',
				detail: { skill_name: 'nda-review' }
			})
		).toContain('nda-review');

		expect(
			eventDescription({
				ts: 't',
				kind: 'retrieval',
				detail: { chunk_count: 5 }
			})
		).toContain('5 chunks');

		expect(
			eventDescription({
				ts: 't',
				kind: 'error',
				detail: { refusal_reason: 'tier_mismatch' }
			})
		).toContain('tier_mismatch');
	});

	it('filterEvents respects selectedKinds', () => {
		const events: ReceiptEvent[] = [
			{ ts: 't1', kind: 'message', detail: {} },
			{ ts: 't2', kind: 'audit', detail: {} },
			{ ts: 't3', kind: 'inference', detail: {} }
		];
		const result = filterEvents(events, ['message', 'audit']);
		expect(result).toHaveLength(2);
		expect(result.map((e) => e.kind)).toEqual(['message', 'audit']);
	});

	it('describes a local reference read without presenting it as citation evidence', () => {
		expect(eventDescription({ts:'t', kind:'audit', detail:{
			action:'skill.reference_read', provider:'built-in:fixture-skill', outcome:'executed'
		}})).toBe('Reference read — built-in:fixture-skill (executed)');
	});

	it('filterEvents returns empty when no kinds match', () => {
		const events: ReceiptEvent[] = [{ ts: 't', kind: 'message', detail: {} }];
		expect(filterEvents(events, ['audit', 'error'])).toHaveLength(0);
	});

	it('ALL_KINDS contains all 6 kinds', () => {
		expect(ALL_KINDS).toEqual(['message', 'inference', 'audit', 'skill', 'retrieval', 'error']);
	});

	it('KIND_ICONS maps each kind to a Tabler line icon, not an emoji (ADR 0045 §5)', () => {
		expect(KIND_ICONS.message).toBe(IconUser);
		expect(KIND_ICONS.inference).toBe(IconBrain);
		expect(KIND_ICONS.audit).toBe(IconFileText);
		expect(KIND_ICONS.skill).toBe(IconTool);
		expect(KIND_ICONS.retrieval).toBe(IconPaperclip);
		expect(KIND_ICONS.error).toBe(IconShield);
	});

	it('KIND_LABELS maps each kind to a chip label', () => {
		expect(KIND_LABELS.retrieval).toBe('retrievals');
		expect(KIND_LABELS.error).toBe('errors');
	});

	it('KIND_DESCRIPTION provides a plain-English hover for every kind', () => {
		for (const kind of ALL_KINDS) {
			const desc = KIND_DESCRIPTION[kind as ReceiptEventKind];
			expect(desc).toBeTruthy();
			expect(desc.length).toBeGreaterThan(40);
			// Hover copy reads as a complete sentence.
			expect(desc.endsWith('.')).toBe(true);
		}
	});

	it('KIND_DESCRIPTION is distinct per kind', () => {
		const descriptions = ALL_KINDS.map((k) => KIND_DESCRIPTION[k as ReceiptEventKind]);
		expect(new Set(descriptions).size).toBe(ALL_KINDS.length);
	});
});

describe('a skill shows once per turn', () => {
	const message = (id: string, role: 'user' | 'assistant'): ReceiptEvent => ({
		ts: '2026-12-24T00:00:00Z',
		kind: 'message',
		detail: { message_id: id, role, message_kind: role }
	});
	const skill = (messageId: string, source: string | null = null): ReceiptEvent => ({
		ts: '2026-12-24T00:00:00Z',
		kind: 'skill',
		detail: { message_id: messageId, skill_name: 'nda-review', source }
	});
	const skills = (events: ReceiptEvent[]) =>
		collapseTurnSkills(events)
			.filter((e) => e.kind === 'skill')
			.map((e) => [e.detail.message_id, e.detail.source]);
	const turn = [message('u1', 'user'), skill('u1', 'sticky'), message('a1', 'assistant')];

	it('keeps the reply’s event, with the source of the request', () => {
		const events = [...turn, skill('a1')];
		expect(skills(events)).toEqual([['a1', 'sticky']]);
		// The fetched events are not rewritten.
		expect(events[3].detail.source).toBeNull();
	});

	it('shows one row in the list, whichever chips are on', () => {
		const html = render(ReceiptsList, {
			props: { events: [...turn, skill('a1')], selectedKinds: ['skill'] }
		}).body;
		expect(html.match(/Skill applied: nda-review/g)).toHaveLength(1);
	});

	it('keeps the request’s event when no reply carries the skill', () => {
		expect(skills(turn)).toEqual([['u1', 'sticky']]);
	});

	it('counts each turn separately, and several replies of one turn once', () => {
		const events = [
			...turn,
			skill('a1'),
			message('a1b', 'assistant'),
			skill('a1b'),
			message('u2', 'user'),
			skill('u2', 'picker'),
			message('a2', 'assistant'),
			skill('a2')
		];
		expect(skills(events)).toEqual([
			['a1', 'sticky'],
			['a2', 'picker']
		]);
	});

	it('keeps a skill that only the reply carries, and events it cannot place', () => {
		expect(skills([message('u1', 'user'), message('a1', 'assistant'), skill('a1')])).toEqual([
			['a1', null]
		]);
		expect(skills([skill('u1'), skill('a1')])).toHaveLength(2);
	});
});
