/**
 * The sign-in screens (interface-redesign Stage 2, P2.12; boards #00 and #01,
 * C32): the web sign-in page, the forced password change and the Word
 * add-in's sign-in dialog.
 *
 * The redesign changes how they look and nothing they do. So the first block
 * pins every form control each page renders, attribute by attribute (type,
 * autocomplete, required, minlength, test ids, label pairing): a restyle that
 * drops or alters one fails here. The second block checks what the boards
 * draw: the plain "LQ.AI" wordmark in place of the "LQ" tile, the wording,
 * sentence-case labels, 44 px fields and the grey ground.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import ChangePasswordPage from '../../../routes/lq-ai/change-password/+page.svelte';
import LoginPage from '../../../routes/lq-ai/login/+page.svelte';
import OauthStartPage from '../../../routes/lq-ai/word-addin/oauth-start/+page.svelte';

const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string): string => readFileSync(resolve(here, path), 'utf8');

const SOURCES = {
	login: '../../../routes/lq-ai/login/+page.svelte',
	changePasswordPage: '../../../routes/lq-ai/change-password/+page.svelte',
	changePasswordCard: '../components/ChangePasswordCard.svelte',
	oauthStart: '../../../routes/lq-ai/word-addin/oauth-start/+page.svelte'
};

/** Text with every run of whitespace as one space, so line breaks in the source do not matter. */
const squash = (text: string): string => text.replace(/\s+/g, ' ');

/** Svelte's hydration markers (`<!--[-->`, `<!--]-->`, `<!---->`) are not markup. */
function stripMarkers(body: string): string {
	return body.replace(/<!--[[\]!]?-?\d*-->/g, '');
}

/**
 * Every form, label, input and button tag, in order, with its attributes
 * sorted and its class and style left out (those are presentation).
 */
export function formControls(body: string): string[] {
	return [...body.matchAll(/<(form|input|button|label)\b([^>]*)>/g)].map((m) => {
		const attrs = [...m[2].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)]
			.filter((a) => a[1] !== 'class' && a[1] !== 'style')
			.map((a) => (a[2] === undefined || a[2] === '' ? a[1] : `${a[1]}=${a[2]}`))
			.sort();
		return [m[1], ...attrs].join(' ');
	});
}

/** Whether every input sits inside a label (implicit association). */
function inputsInsideLabels(body: string): boolean {
	const inputs = [...body.matchAll(/<input\b/g)].map((m) => m.index ?? 0);
	return inputs.every((at) => {
		const open = body.lastIndexOf('<label', at);
		const close = body.lastIndexOf('</label>', at);
		return open > close;
	});
}

const login = stripMarkers(render(LoginPage).body);
const changePassword = stripMarkers(render(ChangePasswordPage).body);
const oauthStart = stripMarkers(render(OauthStartPage).body);

describe('the sign-in screens submit exactly what they did before the restyle', () => {
	it('the sign-in page', () => {
		expect(formControls(login)).toEqual([
			'form',
			'label',
			'input autocomplete=username data-testid=lq-ai-login-email required type=email value',
			'label',
			'input autocomplete=current-password data-testid=lq-ai-login-password required type=password value',
			'button data-testid=lq-ai-login-submit type=submit'
		]);
		expect(inputsInsideLabels(login)).toBe(true);
	});

	it('the sign-in error is announced to screen readers', () => {
		// The error only exists after a failed request, which a server render cannot make.
		const tag = read(SOURCES.login).match(/<div\b[^>]*data-testid="lq-ai-login-error"[^>]*>/)?.[0];
		expect(tag).toContain('role="alert"');
	});

	it('the forced password change', () => {
		expect(formControls(changePassword)).toEqual([
			'button aria-label=Password change required before continuing type=button',
			'form data-testid=lq-ai-change-password-form',
			'label',
			'input data-testid=lq-ai-current-password required type=password value',
			'label',
			'input data-testid=lq-ai-new-password minlength=12 required type=password value',
			'label',
			'input data-testid=lq-ai-confirm-password minlength=12 required type=password value',
			'button data-testid=lq-ai-change-password-submit type=submit'
		]);
		expect(inputsInsideLabels(changePassword)).toBe(true);
	});

	it('the Word add-in sign-in dialog', () => {
		expect(formControls(oauthStart)).toEqual([
			'form',
			'label for=email',
			'input autocomplete=username id=email required type=email value',
			'label for=password',
			'input autocomplete=current-password id=password required type=password value',
			'button disabled type=submit'
		]);
	});

	it('the pin notices a dropped attribute', () => {
		const altered = login.replace('autocomplete="current-password"', '');
		expect(formControls(altered)).not.toEqual(formControls(login));
	});
});

describe('the sign-in screens as the boards draw them (C32)', () => {
	it('show the plain LQ.AI wordmark, not the LQ tile', () => {
		for (const body of [login, changePassword, oauthStart]) {
			expect(body).toMatch(/<span class="(?:lq|oauth)-wordmark[^"]*">LQ\.AI<\/span>/);
			expect(body).not.toMatch(/>\s*LQ\s*</);
		}
	});

	it('title the sign-in page "Sign in" with the board’s line beneath', () => {
		expect(login).toMatch(/<h1\b[^>]*>Sign in<\/h1>/);
		expect(login).toContain("Open-source legal AI, running in your firm's stack.");
		expect(login).not.toContain('Sign in to LQ.AI');
	});

	it('align the Word dialog to the left, header and footnote alike, as board #00 does', () => {
		expect(read(SOURCES.oauthStart)).not.toContain('text-align: center');
	});

	it('title the Word dialog "Sign in" and keep its own line', () => {
		expect(oauthStart).toMatch(/<h1\b[^>]*>Sign in<\/h1>/);
		expect(oauthStart).toContain('Word add-in is requesting access to this deployment.');
	});

	it('word the password change so it is true for everyone who reaches it', () => {
		expect(changePassword).toMatch(/<h1\b[^>]*>Change your password<\/h1>/);
		// True for every way here: a forced change after an admin creates or resets the account,
		// or a change chosen from Account › Password. The api revokes every session on change.
		expect(squash(changePassword)).toContain(
			'Choose a new password of at least 12 characters, different from your current one. You will be signed out everywhere and asked to sign in again.'
		);
		expect(changePassword).not.toContain('first-run admin account');
	});

	it('label the sign-in fields in sentence case, not upper case', () => {
		expect(login).not.toContain('text-transform: uppercase');
		expect(login).toMatch(/>Email<\/span>/);
		expect(login).toMatch(/>Password<\/span>/);
	});

	it('give every field and the submit button 44 px', () => {
		const login = read(SOURCES.login);
		expect(login.match(/\.lq-signin-input\s*\{([^}]+)\}/)?.[1]).toContain('height: 44px');
		expect(login.match(/\.lq-btn-primary\s*\{([^}]+)\}/)?.[1]).toContain('height: 44px');
		const card = read(SOURCES.changePasswordCard);
		expect(card.match(/\.lq-change-password-input\s*\{([^}]+)\}/)?.[1]).toContain('height: 44px');
		expect(card.match(/\.lq-change-password-submit\s*\{([^}]+)\}/)?.[1]).toContain('height: 44px');
		const oauth = read(SOURCES.oauthStart);
		expect(oauth.match(/\.form-row input\s*\{([^}]+)\}/)?.[1]).toContain('height: 44px');
		expect(oauth.match(/\.oauth-submit\s*\{([^}]+)\}/)?.[1]).toContain('height: 44px');
	});

	it('put each card on the inset grey, raised', () => {
		expect(read(SOURCES.login).match(/\.lq-signin-ground\s*\{([^}]+)\}/)?.[1]).toContain(
			'background-color: var(--lq-inset)'
		);
		expect(
			read(SOURCES.changePasswordPage).match(/\.lq-change-password-ground\s*\{([^}]+)\}/)?.[1]
		).toContain('background-color: var(--lq-inset)');
		expect(read(SOURCES.login).match(/\.lq-signin-card\s*\{([^}]+)\}/)?.[1]).toContain(
			'background: var(--lq-raised)'
		);
		expect(
			read(SOURCES.changePasswordCard).match(/\.lq-change-password-card\s*\{([^}]+)\}/)?.[1]
		).toContain('background: var(--lq-raised)');
		expect(read(SOURCES.oauthStart).match(/\.oauth-card\s*\{([^}]+)\}/)?.[1]).toContain(
			'background: var(--lq-raised)'
		);
	});
});
