import assert from 'node:assert/strict';
import { test } from 'node:test';
import YAML from 'yaml';
import { parsePage, serializePage } from '../scripts/lib/markdown.mjs';

test('commit stamps remain strings in both the sync and Astro YAML readers', () => {
  for (const sha of ['014e148', '014e1489', '12345678', 'e557722f8', 'uncommitted']) {
    const data = { checkedAgainst: { sha, date: '2026-12-25', released: false }, order: 0 };
    const page = serializePage(data, 'Example');
    const [, header] = page.match(/^---\n([\s\S]*?)\n---\nExample\n$/);
    assert.deepEqual(YAML.parse(header), data);
    assert.deepEqual(parsePage(page).data, data);
  }
});
