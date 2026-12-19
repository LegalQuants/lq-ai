/**
 * The "Updated" filter and date column shared by All matters and All chats (interface redesign
 * P2.3; boards #06 and #04; C42).
 *
 * The windows are the ones the api's list filters take (A1: `updated_within` = 1d, 7d, 30d, 90d,
 * 365d, rolling), so moving the filter to the server later changes where it runs, not what it
 * offers. Until then the pages filter what they loaded on the `updated_at` of each row.
 */

/** Filter value meaning "any time": the empty string, which is never a window. */
export const UPDATED_ANY = '';

export const UPDATED_WINDOWS = ['1d', '7d', '30d', '90d', '365d'] as const;
export type UpdatedWindow = (typeof UPDATED_WINDOWS)[number];

const DAYS: Record<UpdatedWindow, number> = { '1d': 1, '7d': 7, '30d': 30, '90d': 90, '365d': 365 };

export const UPDATED_OPTIONS: { value: string; label: string }[] = [
	{ value: UPDATED_ANY, label: 'Any time' },
	{ value: '1d', label: 'Past day' },
	{ value: '7d', label: 'Past 7 days' },
	{ value: '30d', label: 'Past 30 days' },
	{ value: '90d', label: 'Past 90 days' },
	{ value: '365d', label: 'Past year' }
];

function isWindow(value: string): value is UpdatedWindow {
	return (UPDATED_WINDOWS as readonly string[]).includes(value);
}

/**
 * Whether a row updated at `iso` falls in `window` counted back from `now`. "Any time" (or a
 * value that is not a window) keeps every row; a date that cannot be read is kept out of a window.
 */
export function updatedWithin(iso: string | null | undefined, window: string, now: number): boolean {
	if (!isWindow(window)) return true;
	const at = iso ? Date.parse(iso) : NaN;
	if (Number.isNaN(at)) return false;
	return at >= now - DAYS[window] * 24 * 60 * 60 * 1000;
}

/**
 * A row's date as the boards write it: "21 Oct", with the year when it is not this year
 * ("21 Oct 2025"). An unreadable date is an empty string, never "Invalid Date".
 */
export function listDate(iso: string | null | undefined, now: number): string {
	const at = iso ? new Date(iso) : null;
	if (!at || Number.isNaN(at.getTime())) return '';
	const sameYear = at.getFullYear() === new Date(now).getFullYear();
	return at.toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'short',
		...(sameYear ? {} : { year: 'numeric' })
	});
}
