<script lang="ts">
	/**
	 * A layout that publishes its own title around one or two child publishers,
	 * rendered with the header after them (pageShell.test.ts).
	 */
	import PageHeader from '../../components/PageHeader.svelte';
	import { usePageShell } from '../../rightSidebar';
	import PageShellPublisher from './PageShellPublisher.svelte';

	export let layoutTitle: string | null = null;
	export let children: string[] = [];

	if (layoutTitle) usePageShell({ title: layoutTitle });
</script>

{#each children as title}
	<PageShellPublisher {title} />
{/each}
<PageHeader pathname="/p" />
