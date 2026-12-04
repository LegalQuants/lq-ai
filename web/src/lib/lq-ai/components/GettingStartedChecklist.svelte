<script lang="ts">
  /**
   * Loads the getting-started signals and draws `HomeChecklistCard` (board #02, C25). The card
   * appears once the signals are read (no flash of five open steps), stays away when every step
   * is done or when this account hid it in this browser, and moves focus on hiding through
   * `onHidden` (the card that had focus unmounts).
   */
  import { onMount } from 'svelte';
  import { auth } from '$lib/lq-ai/auth/store';
  import {
    isPasswordRotated,
    hasRunSkill,
    hasTriedEnhance,
    hasAttachedKnowledge,
    hasSavedSkill
  } from '$lib/lq-ai/getting-started-signals';
  import { readChecklistHidden, showChecklist, writeChecklistHidden } from '../home/home';
  import HomeChecklistCard from './HomeChecklistCard.svelte';

  /** Called after the card is hidden, to put focus somewhere that still exists. */
  export let onHidden: () => void = () => undefined;

  let done: Record<string, boolean> | null = null;
  let hidden = false;

  $: userId = $auth.user?.id ?? null;
  $: hidden = readChecklistHidden(userId);

  onMount(async () => {
    const user = $auth.user;
    const savedSkill = await hasSavedSkill();
    done = {
      password: isPasswordRotated(user),
      skill: hasRunSkill(),
      enhance: hasTriedEnhance(),
      knowledge: hasAttachedKnowledge(),
      'saved-skill': savedSkill
    };
  });

  function hide(): void {
    writeChecklistHidden(userId);
    hidden = true;
    onHidden();
  }
</script>

{#if showChecklist(hidden, done) && done}
  <HomeChecklistCard {done} onHide={hide} />
{/if}
