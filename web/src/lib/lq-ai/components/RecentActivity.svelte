<script lang="ts">
  /**
   * Home's two lists (board #03): the recently updated matters, then the chats you started most
   * recently (no board; kept from main). What loads, and what each section shows when its own
   * request is slow, fails or returns nothing, is decided in `../home/homeLists.ts`. The
   * requests are main's: one page of five from `GET /chats`, and `GET /projects`, which has no
   * limit, so every active matter comes back for the three shown (the sidebar makes the same
   * request; there is no shared store for it yet).
   */
  import { onDestroy, onMount } from 'svelte';
  import { chatsApi, projectsApi } from '$lib/lq-ai/api';
  import { createHomeLists, homeListsBusy } from '../home/homeLists';
  import HomeRecentMatters from './HomeRecentMatters.svelte';
  import HomeRecentChats from './HomeRecentChats.svelte';

  const lists = createHomeLists({
    listProjects: (opts) => projectsApi.listProjects(opts),
    listChats: (opts) => chatsApi.listChats(opts)
  });
  const listsState = lists.state;
  let now = Date.now();

  onMount(() => {
    now = Date.now();
    void lists.load();
  });
  onDestroy(lists.destroy);
</script>

<div class="lq-home-recent" data-testid="lq-ai-recent-activity" aria-busy={homeListsBusy($listsState)}>
  <HomeRecentMatters state={$listsState.matters.state} matters={$listsState.matters.items} {now} />
  <HomeRecentChats state={$listsState.chats.state} chats={$listsState.chats.items} {now} />
</div>

<style>
  .lq-home-recent {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--lq-space-6);
  }
  .lq-home-recent :global(.lq-home-section) {
    display: flex;
    flex-direction: column;
    gap: var(--lq-space-2);
  }
  .lq-home-recent :global(.lq-home-section-head) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--lq-space-3);
  }
  .lq-home-recent :global(.lq-home-section-head h2) {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--lq-text-tertiary);
  }
  .lq-home-recent :global(.lq-home-all) {
    font-size: 12.5px;
    color: var(--lq-text-tertiary);
    text-decoration: none;
    flex: none;
    border-radius: var(--lq-radius-tile);
  }
  .lq-home-recent :global(.lq-home-all:hover) {
    color: var(--lq-text);
    text-decoration: underline;
  }
  .lq-home-recent :global(.lq-home-note),
  .lq-home-recent :global(.lq-home-alert) {
    margin: 0;
    font-size: 13.5px;
    color: var(--lq-text-secondary);
  }
  .lq-home-recent :global(.lq-home-alert) {
    padding: var(--lq-space-2) var(--lq-space-3);
    border-radius: var(--lq-radius-input);
    background: var(--lq-error-bg);
    border: 1px solid var(--lq-error-border);
    color: var(--lq-error-text);
    font-size: 13px;
  }
  .lq-home-recent :global(.lq-home-note a) {
    color: var(--lq-text);
    text-decoration: underline;
  }
  .lq-home-recent :global(a:focus-visible) {
    outline: 2px solid var(--lq-accent);
    outline-offset: 2px;
  }
</style>
