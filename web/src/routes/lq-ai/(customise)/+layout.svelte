<script lang="ts">
	/**
	 * The Customise page (interface-redesign P2.4a; C8, C21): one layout over
	 * Skills, Knowledge, Playbooks and Saved prompts. The `(customise)` group
	 * is not part of the address, so every route keeps its URL.
	 *
	 * It publishes "Customise" as the header title, which the four list pages
	 * show (#09, #13, #15, #21); a page inside an area publishes its own title
	 * over it with the "Customise / <area>" breadcrumb (`customiseBreadcrumb`).
	 * The tab row shows on the list pages only (`CustomiseTabs`).
	 */
	import { page } from '$app/stores';
	import CustomiseTabs from '$lib/lq-ai/components/CustomiseTabs.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	usePageShell({ title: 'Customise' });
</script>

<CustomiseTabs pathname={$page.url.pathname} />
<slot />
