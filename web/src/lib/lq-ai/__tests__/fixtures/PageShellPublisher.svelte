<script lang="ts">
	/** A component that only publishes a header title (pageShell.test.ts). */
	import { usePageShell } from '../../rightSidebar';

	export let title: string;

	usePageShell({ title });
</script>
