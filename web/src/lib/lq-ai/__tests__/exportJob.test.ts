/**
 * The remembered export job: what survives a reload of the account page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LQAIApiError } from '../api/client';
import { finishedExport, forgetExportJob, rememberExportJob, resumeExportJob } from '../exportJob';
import type { ExportJob } from '../types';

let stored: Map<string, string>;

beforeEach(() => {
	stored = new Map();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => stored.get(k) ?? null,
		setItem: (k: string, v: string) => void stored.set(k, v),
		removeItem: (k: string) => void stored.delete(k)
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
});

const answer = (job: Omit<ExportJob, 'job_id'>) =>
	vi.fn(async (jobId: string): Promise<ExportJob> => ({ job_id: jobId, ...job }));

describe('finishedExport', () => {
	const done = { job_id: 'job-1', status: 'completed', download_url: '/b.zip' } as const;

	it('carries the link and the missing files', () => {
		expect(finishedExport({ ...done, missing_files: ['lease.pdf'] })).toEqual({
			kind: 'done',
			downloadUrl: '/b.zip',
			missingFiles: ['lease.pdf']
		});
	});

	it('distinguishes a verified clean export from an unknown copy result', () => {
		expect(finishedExport({ ...done, missing_files: [] })?.missingFiles).toEqual([]);
		expect(finishedExport({ ...done, missing_files: null })?.missingFiles).toBeNull();
		expect(finishedExport(done)?.missingFiles).toBeNull();
	});

	it('is null for a completed job with no link', () => {
		expect(finishedExport({ ...done, download_url: null })).toBeNull();
	});

	it.each(['queued', 'processing', 'failed'] as const)('is null for a %s job', (status) => {
		expect(finishedExport({ ...done, status })).toBeNull();
	});
});

describe('resumeExportJob', () => {
	it('offers a completed export again, and stores the job id but never the URL', async () => {
		rememberExportJob('ana', 'job-1');
		const getJob = answer({
			status: 'completed',
			download_url: '/bundle.zip?sig=secret',
			missing_files: []
		});
		expect(await resumeExportJob('ana', getJob)).toEqual({
			kind: 'done',
			downloadUrl: '/bundle.zip?sig=secret',
			missingFiles: []
		});
		expect(getJob).toHaveBeenCalledWith('job-1');
		expect([...stored.values()]).toEqual(['job-1']);
	});

	it.each([{}, { missing_files: null }])(
		'keeps an unknown result on reload for %j',
		async (fields) => {
			rememberExportJob('ana', 'job-1');
			const getJob = answer({ status: 'completed', download_url: '/older.zip', ...fields });
			expect(await resumeExportJob('ana', getJob)).toEqual({
				kind: 'done',
				downloadUrl: '/older.zip',
				missingFiles: null
			});
		}
	);

	it('still names the missing files after a reload', async () => {
		rememberExportJob('ana', 'job-1');
		const getJob = answer({
			status: 'completed',
			download_url: '/bundle.zip',
			missing_files: ['lease.pdf']
		});
		expect(await resumeExportJob('ana', getJob)).toMatchObject({
			kind: 'done',
			missingFiles: ['lease.pdf']
		});
	});

	it('keeps each user’s job to that user', async () => {
		rememberExportJob('ana', 'job-1');
		const getJob = answer({ status: 'queued' });
		expect(await resumeExportJob('ben', getJob)).toEqual({ kind: 'none' });
		expect(getJob).not.toHaveBeenCalled();
	});

	it.each(['queued', 'processing'] as const)('resumes polling a %s job', async (status) => {
		rememberExportJob('ana', 'job-1');
		expect(await resumeExportJob('ana', answer({ status }))).toEqual({
			kind: 'polling',
			jobId: 'job-1'
		});
		expect(stored.size).toBe(1);
	});

	it('forgets a job whose bundle has expired', async () => {
		rememberExportJob('ana', 'job-1');
		const getJob = answer({ status: 'completed', download_url: null });
		expect(await resumeExportJob('ana', getJob)).toEqual({ kind: 'none' });
		expect(stored.size).toBe(0);
	});

	it('reports a failed job once', async () => {
		rememberExportJob('ana', 'job-1');
		expect(await resumeExportJob('ana', answer({ status: 'failed' }))).toEqual({ kind: 'failed' });
		expect(stored.size).toBe(0);
	});

	it('forgets an unknown job but keeps the id through other errors', async () => {
		const failing = (status: number) => async (): Promise<ExportJob> => {
			throw new LQAIApiError(status, `http_${status}`, 'nope');
		};
		rememberExportJob('ana', 'job-1');
		for (const status of [403, 503]) {
			expect(await resumeExportJob('ana', failing(status))).toEqual({ kind: 'none' });
			expect(stored.size).toBe(1);
		}
		expect(await resumeExportJob('ana', failing(404))).toEqual({ kind: 'none' });
		expect(stored.size).toBe(0);
	});

	it('does not forget a newer job when an older one is dropped', () => {
		rememberExportJob('ana', 'job-2');
		forgetExportJob('ana', 'job-1');
		expect([...stored.values()]).toEqual(['job-2']);
	});

	it('does nothing when storage is unavailable', async () => {
		vi.stubGlobal('localStorage', undefined);
		expect(() => rememberExportJob('ana', 'job-1')).not.toThrow();
		expect(await resumeExportJob('ana', answer({ status: 'queued' }))).toEqual({ kind: 'none' });
	});
});

describe('the account panel', () => {
	// The panel cannot be mounted here (no DOM); the Cypress case reloads it.
	const panel = readFileSync(
		resolve(
			dirname(fileURLToPath(import.meta.url)),
			'../components/AccountExportDeletePanel.svelte'
		),
		'utf8'
	);

	it('remembers a started job and resumes it once mounted', () => {
		expect(panel).toContain('rememberExportJob(userId, job.job_id)');
		expect(panel).toContain('$: if (mounted && userId) void resumeExport(userId);');
		expect(panel).toContain('await resumeExportJob(userId, getExportJob)');
		expect(panel).toContain('Start a new export');
	});
});
