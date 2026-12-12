<script lang="ts">
	/** A page that publishes its header with `usePageShell`, rendered beside the header (pageShell.test.ts). */
	import PageHeader from '../../components/PageHeader.svelte';
	import { usePageShell } from '../../rightSidebar';

	export let title: string;
	export let pathname: string;

	usePageShell({ title });
</script>

<PageHeader {pathname} />
