<script lang="ts">
  /**
   * Home (interface redesign P2.2; boards #03 and #02; C20, C23, C25): a chat start page. The
   * greeting, the message box, the one data line, the tools, the getting-started card, then the
   * recently updated matters and the chats you started most recently.
   *
   * The box works as the matter page's does: it creates one chat (no matter), leaves the text for
   * that chat, and opens it with the text in its message box, unsent. It has no model button (no
   * chat exists yet to show the model's alias target and tier for, ADR 0011), no + menu and no
   * matter picker: the opened chat has all three.
   *
   * Home has no page header (its board draws none): the greeting is its h1.
   */
  import { onDestroy, onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { initPreferences } from '$lib/lq-ai/stores/preferences';
  import GuidedDashboardWelcome from '$lib/lq-ai/components/GuidedDashboardWelcome.svelte';
  import GuidedDashboardTrustPanel from '$lib/lq-ai/components/GuidedDashboardTrustPanel.svelte';
  import FeaturedToolsRow from '$lib/lq-ai/components/FeaturedToolsRow.svelte';
  import GettingStartedChecklist from '$lib/lq-ai/components/GettingStartedChecklist.svelte';
  import RecentActivity from '$lib/lq-ai/components/RecentActivity.svelte';
  import MessageBox from '$lib/lq-ai/components/MessageBox.svelte';
  import { createListedChat } from '$lib/lq-ai/chat/selection';
  import { stashComposerPrefill } from '$lib/lq-ai/chat/composerPrefill';
  import { chatHref } from '$lib/lq-ai/run/links';
  import { createHomeStarter } from '$lib/lq-ai/home/home';
  import type { Chat } from '$lib/lq-ai/types';

  onMount(() => {
    initPreferences();
  });

  let box: MessageBox;
  let draft = '';
  let starting = false;
  let startError: string | null = null;
  /** A chat that was created but could not be given its text: linked from the error. */
  let stranded: Chat | null = null;

  let mounted = true;
  onDestroy(() => {
    mounted = false;
  });

  const starter = createHomeStarter({
    create: () => createListedChat(null),
    stash: stashComposerPrefill,
    open: async (chat) => {
      draft = '';
      await goto(chatHref(chat.id));
    },
    current: () => mounted
  });

  async function startChat(): Promise<void> {
    if (starting || !draft.trim()) return;
    starting = true;
    startError = null;
    stranded = null;
    const outcome = await starter(draft);
    starting = false;
    if (!outcome || outcome.kind === 'opened') return;
    startError = outcome.message;
    if (outcome.kind === 'stranded') stranded = outcome.chat;
    // The send button was disabled while starting; put the caret back with the text.
    box?.focus();
  }

  function onBoxKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    void startChat();
  }
</script>

<div class="lq-dashboard lq-home">
  <GuidedDashboardWelcome />

  <div class="lq-home-start" data-testid="lq-home-start">
    <MessageBox
      bind:this={box}
      bind:value={draft}
      label="Message"
      placeholder="Ask LQ.AI a question"
      minRows={2}
      sendDisabled={!draft.trim() || starting}
      sending={starting}
      sendLabel="Open in a new chat"
      onSend={() => void startChat()}
      on:keydown={onBoxKeydown}
    />
    <p class="lq-home-start-note">
      Your text opens in a new chat, where you choose the model and send it.
    </p>
    {#if startError}
      <p class="lq-home-start-alert" role="alert" data-testid="lq-home-start-error">
        {startError}
        {#if stranded}<a href={chatHref(stranded.id)}>Open the new chat</a>{/if}
      </p>
    {/if}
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
  .lq-home-start-alert {
    margin: 0;
    padding: var(--lq-space-2) var(--lq-space-3);
    border-radius: var(--lq-radius-input);
    background: var(--lq-error-bg);
    border: 1px solid var(--lq-error-border);
    color: var(--lq-error-text);
    font-size: 13px;
  }
  .lq-home-start-alert a {
    color: inherit;
    text-decoration: underline;
  }
  @media (max-width: 640px) {
    .lq-home {
      padding: var(--lq-space-8) var(--lq-space-4) var(--lq-space-6);
    }
  }
</style>
