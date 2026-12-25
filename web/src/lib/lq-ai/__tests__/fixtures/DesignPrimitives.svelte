<script lang="ts">
	import LqButton from '../../components/shared/LqButton.svelte';
	import LqPill from '../../components/shared/LqPill.svelte';
	import LqSwitch from '../../components/shared/LqSwitch.svelte';
	import LqGroup from '../../components/shared/LqGroup.svelte';
	import LqStack from '../../components/shared/LqStack.svelte';
	import LqHoverCard from '../../components/shared/LqHoverCard';
	import LqTable from '../../components/shared/LqTable';
	import LqSearchRow from '../../components/shared/LqSearchRow.svelte';
	import LqFilterRow from '../../components/shared/LqFilterRow.svelte';
	import LqFilterSelect from '../../components/shared/LqFilterSelect.svelte';
	import LqRowMenu from '../../components/shared/LqRowMenu.svelte';
	import LqPillCell from '../../components/shared/LqPillCell.svelte';
	import LqListCount from '../../components/shared/LqListCount.svelte';
	import { LQ_TONES } from '../../components/shared/types';
	import TierBadge from '../../components/TierBadge.svelte';
	import TierDetailsPanel from '../../components/TierDetailsPanel.svelte';
	import EnhancedDiffModal from '../../components/EnhancedDiffModal.svelte';
	import CitationLedgerPanel from '../../components/CitationLedgerPanel.svelte';

	let clicks = 0;
	let removals = 0;
	let checked = false;
	let changes = 0;
	let tierOpen = false;
	let diffOpen = false;
	let ledgerOpen = false;

	// The list pattern (S2-3).
	let query = '';
	let status = 'active';
	let access = 'all';
	let selectedMatter = 'kestrel';
	let fired: string[] = [];
	let afterConfirm = '';
	let menuOpen: Record<string, boolean> = {};
	const matters = [
		{
			id: 'kestrel',
			name: 'Kestrel Logistics — MSA renewal',
			contents: ['2 chats', '2 files', '1 knowledge base', '2 skills', '3 playbooks'],
			updated: '21 Oct'
		},
		{ id: 'larkspur', name: 'Project Larkspur', contents: ['1 file', '1 skill'], updated: '20 Oct' },
		{ id: 'handbook', name: 'Employee handbook refresh 2027', contents: [], updated: '20 Oct' }
	];
	const menuFor = (name: string) => [
		{ id: 'rename', label: 'Rename', onSelect: () => (fired = [...fired, `rename ${name}`]) },
		{
			id: 'archive',
			label: 'Archive',
			destructive: true,
			onSelect: () => (fired = [...fired, `archive ${name}`])
		},
		{
			id: 'delete',
			label: 'Delete',
			destructive: true,
			onSelect: () => (fired = [...fired, `delete ${name}`])
		}
	];
	$: shownMatters = matters.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()));
</script>

<LqStack gap="md">
	<LqGroup gap="sm">
		{#each LQ_TONES as tone}
			<LqButton variant="subtle" {tone}>{tone}</LqButton>
		{/each}
	</LqGroup>
	<LqGroup gap="sm">
		<LqButton
			class="caller-class"
			data-testid="activate"
			aria-label="Activate"
			on:click={() => clicks++}>Activate</LqButton
		>
		<LqButton disabled data-testid="disabled" on:click={() => clicks++}>Disabled</LqButton>
		<LqPill text="Skill" data-testid="pill" onClick={() => clicks++} onRemove={() => removals++} />
		<LqSwitch
			class="caller-class"
			bind:checked
			aria-label="Keep skills on"
			data-testid="switch"
			onCheckedChange={() => changes++}
		/>
	</LqGroup>
	<p data-testid="counts">
		Clicks {clicks}; removals {removals}; checked {checked}; changes {changes}
	</p>
	<LqGroup gap="sm">
		<TierBadge tier={3} on:open={() => (tierOpen = true)} />
		<LqButton on:click={() => (diffOpen = true)}>Compare prompt</LqButton>
		<LqButton on:click={() => (ledgerOpen = true)}>Citation ledger</LqButton>
		<LqHoverCard>
			<LqHoverCard.Target><LqButton>Hover reference</LqButton></LqHoverCard.Target>
			<LqHoverCard.Dropdown data-testid="hover-content">Additional information</LqHoverCard.Dropdown
			>
		</LqHoverCard>
	</LqGroup>

	<LqStack gap="md" maxWidth={960} data-testid="list-pattern">
		<LqSearchRow label="Search matters" bind:value={query} data-testid="search">
			<LqButton slot="action">New matter</LqButton>
		</LqSearchRow>
		<LqFilterRow label="Filter matters">
			<LqFilterSelect
				label="Access"
				options={[
					{ value: 'all', label: 'All' },
					{ value: 'mine', label: 'Mine' },
					{ value: 'shared', label: 'Shared with me' }
				]}
				bind:value={access}
				data-testid="filter-access"
			/>
			<LqFilterSelect
				label="Status"
				options={[
					{ value: 'active', label: 'Active' },
					{ value: 'archived', label: 'Archived' },
					{ value: 'any', label: 'Any' }
				]}
				bind:value={status}
				data-testid="filter-status"
			/>
		</LqFilterRow>
		<LqTable caption="Matters">
			<LqTable.Head>
				<LqTable.Row>
					<LqTable.Th>Matter</LqTable.Th>
					<LqTable.Th width="260px">Contents</LqTable.Th>
					<LqTable.Th align="end" width="90px">Updated</LqTable.Th>
					<LqTable.Th width="56px"><span class="sr-only">Actions</span></LqTable.Th>
				</LqTable.Row>
			</LqTable.Head>
			<LqTable.Body>
				{#each shownMatters as matter (matter.id)}
					<LqTable.Row selected={matter.id === selectedMatter}>
						<LqTable.Th scope="row">
							<button
								type="button"
								style="all: unset; cursor: pointer"
								aria-pressed={matter.id === selectedMatter}
								on:click={() => (selectedMatter = matter.id)}>{matter.name}</button
							>
						</LqTable.Th>
						<LqTable.Td>
							<LqPillCell
								items={matter.contents.map((label) => ({ label }))}
								noun="item"
								emptyText="Nothing added yet"
							/>
						</LqTable.Td>
						<LqTable.Td align="end">{matter.updated}</LqTable.Td>
						<LqTable.Td align="end">
							<LqRowMenu
								rowId={matter.id}
								subject={matter.name}
								items={menuFor(matter.name)}
								bind:open={menuOpen[matter.id]}
								onAfterConfirm={(item) => (afterConfirm = `${item.id} ${matter.name}`)}
								data-testid="menu-{matter.id}"
							/>
						</LqTable.Td>
					</LqTable.Row>
				{/each}
			</LqTable.Body>
		</LqTable>
		<LqListCount count={shownMatters.length} noun="matter" />
		<!-- The same menu instance follows selection, even for duplicate names. -->
		<LqRowMenu
			rowId={selectedMatter}
			subject="Selected matter"
			items={menuFor(selectedMatter)}
			data-testid="selected-menu"
		/>
		<!-- A list with no visible header row (#09, #21), a repeated tag and a
		     pill too long for its column (#13). -->
		<LqTable caption="Skills" size="sm" data-testid="skills-table">
			<LqTable.Head hidden>
				<LqTable.Row>
					<LqTable.Th>Skill</LqTable.Th>
					<LqTable.Th width="200px">Used in</LqTable.Th>
				</LqTable.Row>
			</LqTable.Head>
			<LqTable.Body>
				<LqTable.Row>
					<LqTable.Th scope="row">NDA Review</LqTable.Th>
					<LqTable.Td>
						<LqPillCell
							items={[
								{ label: 'Kestrel Logistics — MSA renewal and route optimisation' },
								{ label: 'Project Larkspur' }
							]}
							noun="matter"
						/>
					</LqTable.Td>
				</LqTable.Row>
				<LqTable.Row>
					<LqTable.Th scope="row">Contract Q&amp;A</LqTable.Th>
					<LqTable.Td>
						<LqPillCell items={[{ label: 'contracts' }, { label: 'contracts' }]} />
					</LqTable.Td>
				</LqTable.Row>
			</LqTable.Body>
		</LqTable>
		<p data-testid="fired">
			Fired: {fired.join('; ') || 'nothing'}; after confirm: {afterConfirm || 'nothing'}; access
			{access}; status {status}
		</p>
		<!-- Closes every row menu from the page (the stale-confirm scenario). -->
		<LqButton
			variant="outline"
			tone="neutral"
			data-testid="close-menus"
			on:click={() => (menuOpen = {})}>Close menus from the page</LqButton
		>
	</LqStack>
</LqStack>
{#if tierOpen}<TierDetailsPanel
		tier={3}
		provider="Example provider"
		model="Example model"
		on:close={() => (tierOpen = false)}
	/>{/if}
{#if diffOpen}<EnhancedDiffModal
		original="Original prompt"
		enhanced="Enhanced prompt"
		on:close={() => (diffOpen = false)}
	/>{/if}
<CitationLedgerPanel open={ledgerOpen} entries={[]} onClose={() => (ledgerOpen = false)} />
