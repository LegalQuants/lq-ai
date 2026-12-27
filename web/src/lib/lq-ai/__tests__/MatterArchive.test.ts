/**
 * Archiving a matter from the web. The api's `ProjectUpdateRequest` has an `archived` flag and
 * forbids unknown fields (`api/app/schemas/projects.py`), so the request must send
 * `{ archived: true }`; the `archived_at` it used to send was refused with a 422.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { ARCHIVE_MATTER_PATCH } from '../components/MatterRailMetadata.svelte';

const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(resolve(here, path), 'utf8');

describe('archiving a matter', () => {
	it('sends the field the api accepts', () => {
		expect(ARCHIVE_MATTER_PATCH).toEqual({ archived: true });
	});

	it('is the body of the archive request, and archived_at is never sent', () => {
		const source = read('../components/MatterRailMetadata.svelte');
		expect(source).toContain('projectsApi.patchProject(matter.id, ARCHIVE_MATTER_PATCH)');
		expect(source).not.toMatch(/patchProject\([^)]*archived_at/);
	});

	it('matches the api schema: an archived flag on a request that forbids extra fields', () => {
		const schema = read('../../../../../api/app/schemas/projects.py');
		const update = schema.slice(schema.indexOf('class ProjectUpdateRequest'));
		const body = update.slice(0, update.indexOf('\nclass '));
		expect(body).toContain('model_config = ConfigDict(extra="forbid")');
		expect(body).toMatch(/\n {4}archived: bool \| None = None/);
		expect(body).not.toContain('archived_at');
	});
});
