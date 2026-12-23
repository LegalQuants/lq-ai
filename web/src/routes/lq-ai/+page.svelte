<script lang="ts">
  /**
   * Home (interface redesign P2.2; boards #03 and #02; C20, C23, C25): a chat start page. The
   * greeting, the message box, the one data line, the tools, the getting-started card, then the
   * recently updated matters and the chats you started most recently.
   *
   * The box works as the matter page's does (`chat/boxStart.ts`): it creates one chat (no
   * matter), leaves the text for that chat, and opens it with the text in its message box,
   * unsent. While the chat is created the box is read-only and its button says "Opening…". It has
   * no model button (no chat exists yet to show the model's alias target and tier for, ADR 0011),
   * no + menu and no matter picker: the opened chat has all three.
   *
   * Home has no page header (its board draws none): the greeting is its h1.
   */
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import GuidedDashboardWelcome from '$lib/lq-ai/components/GuidedDashboardWelcome.svelte';
  import GuidedDashboardTrustPanel from '$lib/lq-ai/components/GuidedDashboardTrustPanel.svelte';
  import FeaturedToolsRow from '$lib/lq-ai/components/FeaturedToolsRow.svelte';
  import GettingStartedChecklist from '$lib/lq-ai/components/GettingStartedChecklist.svelte';
  import RecentActivity from '$lib/lq-ai/components/RecentActivity.svelte';
  import MessageBox from '$lib/lq-ai/components/MessageBox.svelte';
  import BoxStartAlert from '$lib/lq-ai/components/BoxStartAlert.svelte';
  import { createListedChat } from '$lib/lq-ai/chat/selection';
  import { boxBusy } from '$lib/lq-ai/chat/boxStart';
  import { runningStarts } from '$lib/lq-ai/chat/startChat';
  import { HOME_START_KEY, createHomeBoxStart } from '$lib/lq-ai/home/home';

  let box: MessageBox;
  const start = createHomeBoxStart({
    createChat: createListedChat,
    navigate: (href) => goto(href),
    focusBox: () => box?.focus()
  });
  const draft = start.draft;
  const startState = start.state;
  onDestroy(start.destroy);

  $: busy = boxBusy($startState, $runningStarts, HOME_START_KEY);
</script>

<div class="lq-dashboard lq-home">
  <GuidedDashboardWelcome />

  <div class="lq-home-start" data-testid="lq-home-start">
    <MessageBox
      bind:this={box}
      bind:value={$draft}
      label="Message"
      placeholder="Ask LQ.AI a question"
      minRows={2}
      readonly={busy}
      sendDisabled={!$draft.trim() || busy}
      sending={busy}
      sendLabel="Open in a new chat"
      onSend={() => void start.activate()}
      on:keydown={start.keydown}
    />
    <p class="lq-home-start-note">
      Your text opens in a new chat, where you choose the model and send it.
    </p>
    <BoxStartAlert
      error={$startState.error}
      stranded={$startState.stranded}
      testId="lq-home-start-error"
    />
  </div>

  <GuidedDashboardTrustPanel />
  <FeaturedToolsRow />
  <GettingStartedChecklist onHidden={() => box?.focus()} />
  <RecentActivity />
</div>

<style>
  .lq-home {
    width: 100%;
    /* 720 px: the board's column, as the chat's. */
    max-width: calc(720px + var(--lq-space-8) * 2);
    margin: 0 auto;
    box-sizing: border-box;
    /* 96 px above the greeting (three 32 px steps): the board's 150 px, less the header row
       Home does not have. */
    padding: calc(var(--lq-space-8) * 3) var(--lq-space-8) var(--lq-space-8);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--lq-space-5);
  }
  .lq-home-start {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--lq-space-2);
  }
  .lq-home-start-note {
    margin: 0;
    font-size: 12.5px;
    color: var(--lq-text-tertiary);
    text-align: center;
  }
  @media (max-width: 640px) {
    .lq-home {
      padding: var(--lq-space-8) var(--lq-space-4) var(--lq-space-6);
    }
  }
  /* Preserve the composer width beside the collapsed shell rail. */
  @media (max-width: 360px) {
    .lq-home-start {
      width: calc(100% + 2 * var(--lq-space-4));
    }
    .lq-home-start-note {
      padding-inline: var(--lq-space-4);
    }
  }
</style>
