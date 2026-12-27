/**
 * Remembers this browser's latest data-export job, so that the account page can
 * offer the download again after a reload.
 *
 * Only the job id is stored, per user. The download URL is never stored: it is
 * presigned for up to 24 hours, and polling the job mints a fresh one
 * until the bundle expires.
 */
import { LQAIApiError } from './api/client';
import type { ExportJob } from './types';

const storageKey = (userId: string): string => `lq_ai_export_job:${userId}`;

export type FinishedExport = { kind: 'done'; downloadUrl: string; missingFiles: string[] | null };

export type ResumedExport =
	| { kind: 'none' }
	| { kind: 'polling'; jobId: string }
	| FinishedExport
	| { kind: 'failed' };

export function rememberExportJob(userId: string, jobId: string): void {
	try {
		localStorage.setItem(storageKey(userId), jobId);
	} catch {
		// Storage may be unavailable; the export still works until a reload.
	}
}

function recalledExportJob(userId: string): string | null {
	try {
		return localStorage.getItem(storageKey(userId));
	} catch {
		return null;
	}
}

/** Forget `jobId`, unless a newer job has replaced it in the meantime. */
export function forgetExportJob(userId: string, jobId: string): void {
	try {
		if (recalledExportJob(userId) === jobId) localStorage.removeItem(storageKey(userId));
	} catch {
		// As above.
	}
}

/** What to show for a completed job with a download link; null for any other job. */
export function finishedExport(job: ExportJob): FinishedExport | null {
	if (job.status !== 'completed' || !job.download_url) return null;
	// Older workers only wrote ZIP markers. An older API may omit the field altogether.
	return { kind: 'done', downloadUrl: job.download_url, missingFiles: job.missing_files ?? null };
}

/** Ask the server where the remembered job stands. */
export async function resumeExportJob(
	userId: string,
	getJob: (jobId: string) => Promise<ExportJob>
): Promise<ResumedExport> {
	const jobId = recalledExportJob(userId);
	if (!jobId) return { kind: 'none' };
	let job: ExportJob;
	try {
		job = await getJob(jobId);
	} catch (e: unknown) {
		// Only "no such job" is final. Keep the id through any other failure.
		if (e instanceof LQAIApiError && e.status === 404) forgetExportJob(userId, jobId);
		return { kind: 'none' };
	}
	if (job.status === 'queued' || job.status === 'processing') return { kind: 'polling', jobId };
	const finished = finishedExport(job);
	if (finished) return finished;
	// Failed, or completed with no URL because the bundle has expired.
	forgetExportJob(userId, jobId);
	return job.status === 'failed' ? { kind: 'failed' } : { kind: 'none' };
}
