/**
 * The export panel's finished state, rendered to HTML in node (`svelte/server`): the warning
 * that names the files left out, and the retry button. SSR runs no handlers, so what the
 * button does is pinned from the source.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from 'svelte/server';

import AccountExportDeletePanel from '../components/AccountExportDeletePanel.svelte';

function panel(missingFiles: string[] | null): string {
	const exportState = { kind: 'done', downloadUrl: '/bundle.zip', missingFiles };
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return render(AccountExportDeletePanel as any, { props: { exportState } }).body.replace(
		/<!--[\s\S]*?-->/g,
		''
	);
}

const buttons = (body: string): string[] =>
	[...body.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].trim());

describe('AccountExportDeletePanel, finished export', () => {
	it('warns, names each missing file and offers a retry', () => {
		const body = panel(['lease.pdf', 'side letter.docx']);
		expect(body).toContain('role="alert"');
		expect(body).toContain('these files could not be copied into it');
		expect(body).toMatch(/<li[^>]*>lease\.pdf<\/li>/);
		expect(body).toMatch(/<li[^>]*>side letter\.docx<\/li>/);
		expect(buttons(body)).toContain('Try again');
		expect(body).toContain('href="/bundle.zip"');
	});

	it('shows no warning when every file was copied', () => {
		const body = panel([]);
		expect(body).toContain('Your export is ready.');
		expect(body).not.toContain('role="alert"');
		expect(body).not.toContain('could not be copied');
		expect(buttons(body)).not.toContain('Try again');
		expect(buttons(body)).toContain('Start a new export');
	});

	it('asks the user to check an older ZIP before deletion and keeps the download', () => {
		const body = panel(null);
		expect(body).toContain('role="alert"');
		expect(body).toContain('href="/bundle.zip"');
		expect(body).not.toContain('Your export is ready.');
		expect(body).toMatch(/Before deleting your account[\s\S]*files\/[\s\S]*__MISSING\.txt/);
		expect(buttons(body)).toContain('Start a new export');
	});

	it('starts a new export from the retry button', () => {
		const source = readFileSync(
			resolve(
				dirname(fileURLToPath(import.meta.url)),
				'../components/AccountExportDeletePanel.svelte'
			),
			'utf8'
		);
		expect(source).toMatch(
			/on:click=\{handleStartExport\}>\s*\{exportState\.missingFiles\?\.length \? 'Try again'/
		);
	});
});
