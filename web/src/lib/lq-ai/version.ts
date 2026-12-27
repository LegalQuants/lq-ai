/**
 * LQ.AI's release number, for the attribution line.
 *
 * The web bundle has no version of its own: `package.json` carries Open
 * WebUI's. The release workflow passes the release tag to the web image as
 * the `LQ_AI_VERSION` build argument, and `vite.config.ts` bakes it in at
 * build time. Local builds and dry runs carry no release number, so the
 * line is shown without one.
 */

// Replaced by Vite's `define` at build time; absent outside a Vite build.
declare const LQ_AI_VERSION: string | undefined;

const RELEASE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/**
 * The release number as "v0.9.2", or an empty string when the build carries
 * none or carries something that is not a release number (a dry run's
 * "dryrun-<sha>", say).
 */
export function releaseLabel(raw: string | undefined): string {
	const value = (raw ?? '').trim().replace(/^v/, '');
	return RELEASE.test(value) ? `v${value}` : '';
}

export const lqAiRelease = releaseLabel(
	typeof LQ_AI_VERSION === 'undefined' ? undefined : LQ_AI_VERSION
);
