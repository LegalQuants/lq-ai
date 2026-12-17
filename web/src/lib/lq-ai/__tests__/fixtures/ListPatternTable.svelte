<script lang="ts">
	// Server-render fixture for ListPattern.test.ts: the list pattern as a page
	// would compose it (S06, All matters).
	import LqTable from '../../components/shared/LqTable';
	import LqSearchRow from '../../components/shared/LqSearchRow.svelte';
	import LqButton from '../../components/shared/LqButton.svelte';
	import LqPillCell from '../../components/shared/LqPillCell.svelte';
	import LqListCount from '../../components/shared/LqListCount.svelte';

	export let selectedId = 'kestrel';
	export let hideHead = false;
	export let withAction = true;

	const matters = [
		{ id: 'kestrel', name: 'Kestrel Logistics', contents: ['2 chats', '2 files'], updated: '21 Oct' },
		{ id: 'larkspur', name: 'Project Larkspur', contents: [], updated: '20 Oct' }
	];
</script>

{#if withAction}
	<LqSearchRow label="Search matters" name="q">
		<LqButton slot="action" data-testid="main-action">New matter</LqButton>
	</LqSearchRow>
{:else}
	<LqSearchRow label="Search chats" placeholder="Search chats by title or text" />
{/if}
<LqTable caption="Matters" class="fixture-frame" data-testid="table">
	<LqTable.Head hidden={hideHead}>
		<LqTable.Row>
			<LqTable.Th>Matter</LqTable.Th>
			<LqTable.Th width="260px">Contents</LqTable.Th>
			<LqTable.Th align="end" width="90px">Updated</LqTable.Th>
		</LqTable.Row>
	</LqTable.Head>
	<LqTable.Body>
		{#each matters as matter (matter.id)}
			<LqTable.Row selected={matter.id === selectedId} data-row={matter.id}>
				<LqTable.Th scope="row"><a href="/lq-ai/matters/{matter.id}">{matter.name}</a></LqTable.Th>
				<LqTable.Td>
					<LqPillCell
						items={matter.contents.map((label) => ({ label }))}
						emptyText="Nothing added yet"
					/>
				</LqTable.Td>
				<LqTable.Td align="end">{matter.updated}</LqTable.Td>
			</LqTable.Row>
		{/each}
	</LqTable.Body>
</LqTable>
<LqListCount count={matters.length} noun="matter" />
