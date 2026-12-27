import { apiRequest, LQ_AI_API_BASE_URL } from '../api/client';
import { currentSessionGeneration, getCurrentUser } from './store';
import { validWordMount } from './wordWindow';

interface OfficeDialog {
	onReady(): Promise<unknown>;
	EventType: { DialogParentMessageReceived: string };
	context: {
		ui: {
			addHandlerAsync(
				event: string,
				handler: (event: { origin?: string; message: string }) => void,
				callback: (result: { status: string }) => void
			): void;
			messageParent(message: string, options: { targetOrigin: string }): void;
		};
	};
}

interface Binding {
	state: string;
	callback: string;
	code_challenge: string;
	code_challenge_method: 'S256';
}

export interface WordDialog {
	authorize(account: string): Promise<void>;
	deny(): void;
}

const nonce = (value: unknown) => typeof value === 'string' && /^[\w-]{43}$/.test(value);

async function loadOffice(): Promise<OfficeDialog> {
	await new Promise<void>((resolve, reject) => {
		const script = document.createElement('script');
		script.src = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
		script.onload = () => resolve();
		script.onerror = () => reject(new Error('Office unavailable'));
		document.head.appendChild(script);
	});
	const { Office } = window as unknown as { Office: OfficeDialog };
	await Office.onReady();
	return Office;
}

/** No query or fragment supplied by a browser can stand in for a parent message. */
export async function connectWord(
	url: URL,
	signal: AbortSignal,
	load = loadOffice
): Promise<WordDialog> {
	const origin = url.origin;
	const callback = origin + '/lq-ai/login';
	if (
		url.protocol !== 'https:' ||
		url.pathname !== '/lq-ai/login' ||
		url.searchParams.getAll('word').join() !== '1' ||
		!validWordMount(LQ_AI_API_BASE_URL)
	) {
		throw new Error('Invalid Word deployment');
	}
	const office = await load();
	signal.throwIfAborted();
	const ui = office.context.ui;
	const post = (message: object) =>
		ui.messageParent(JSON.stringify(message), { targetOrigin: origin });
	let active = true;
	const binding = await new Promise<Binding>((resolve, reject) => {
		function fail() {
			active = false;
			reject(new Error('Invalid Office handoff'));
		}
		signal.addEventListener('abort', fail, { once: true });
		let bound = false;
		ui.addHandlerAsync(
			office.EventType.DialogParentMessageReceived,
			(event) => {
				try {
					if (event.origin !== origin || bound || !active) return fail();
					const body = JSON.parse(event.message);
					if (
						body.type !== 'word' ||
						body.api !== LQ_AI_API_BASE_URL ||
						body.callback !== callback ||
						!nonce(body.state) ||
						!nonce(body.code_challenge) ||
						body.code_challenge_method !== 'S256' ||
						Object.keys(body).length !== 6
					)
						return fail();
					bound = true;
					resolve({
						state: body.state,
						code_challenge: body.code_challenge,
						code_challenge_method: 'S256',
						callback
					});
				} catch {
					fail();
				}
			},
			(result) => {
				if (result.status !== 'succeeded' || !active) return fail();
				try {
					post({ type: 'ready' });
				} catch {
					fail();
				}
			}
		);
	});
	let busy = false;
	return {
		deny() {
			if (!active) return;
			active = false;
			post({ type: 'denied' });
		},
		async authorize(account) {
			const generation = currentSessionGeneration();
			const valid = () =>
				active &&
				!signal.aborted &&
				generation !== null &&
				generation === currentSessionGeneration() &&
				getCurrentUser()?.id === account;
			if (busy || !valid()) throw new Error('Sign-in changed');
			busy = true;
			try {
				const result = await apiRequest<{ state: string; code: string }>(
					'/word-addin/auth/authorize',
					{
						method: 'POST',
						body: { ...binding, account },
						skipRefresh: true,
						signal
					}
				);
				if (!valid() || result.state !== binding.state || !nonce(result.code))
					throw new Error('Invalid grant');
				active = false;
				post({ type: 'authorized', state: binding.state, code: result.code });
			} finally {
				busy = false;
			}
		}
	};
}
