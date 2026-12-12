<script lang="ts">
  /**
   * Draws `HomeChecklistCard` (board #02, C25) from `createChecklist` (`../home/homeLists.ts`):
   * the card appears once the signals are read (no flash of five open steps), stays away when
   * every step is done or when this account hid it in this browser, and moves focus on hiding
   * through `onHidden` (the card that had focus unmounts).
   */
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { auth } from '$lib/lq-ai/auth/store';
  import * as signals from '$lib/lq-ai/getting-started-signals';
  import { showChecklist } from '../home/home';
  import { createChecklist, readChecklistDone } from '../home/homeLists';
  import HomeChecklistCard from './HomeChecklistCard.svelte';

  /** Called after the card is hidden, to put focus somewhere that still exists. */
  export let onHidden: () => void = () => undefined;

  const user = get(auth).user ?? null;
  const checklist = createChecklist({
    userId: user?.id ?? null,
    read: () => readChecklistDone(user, signals),
    onHidden: () => onHidden()
  });
  const cardState = checklist.state;

  onMount(() => {
    void checklist.load();
  });
</script>

{#if showChecklist($cardState.hidden, $cardState.done) && $cardState.done}
  <HomeChecklistCard done={$cardState.done} onHide={checklist.hide} />
{/if}
