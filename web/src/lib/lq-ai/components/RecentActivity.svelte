<script lang="ts">
  /**
   * Home's two lists (board #03): the recently updated matters, then the chats you started most
   * recently (no board; kept from main). Each list has its own request, started at once and
   * settled on its own, so a slow or failed one leaves the other working, and each shows its own
   * loading, error and empty state. The requests are main's: one page of five from `GET /chats`,
   * and `GET /projects`, which has no limit, so every active matter comes back for the three
   * shown (the sidebar makes the same request; there is no shared store for it yet).
   */
  import { onMount } from 'svelte';
  import { chatsApi, projectsApi } from '$lib/lq-ai/api';
  import type { Chat, Project } from '$lib/lq-ai/types';
  import { HOME_CHATS_LIMIT, recentlyUpdatedMatters } from '../home/home';
  import HomeRecentMatters from './HomeRecentMatters.svelte';
  import HomeRecentChats from './HomeRecentChats.svelte';

  type State = 'loading' | 'ready' | 'error';

  let chats: Chat[] = [];
  let chatsState: State = 'loading';
  let matters: Project[] = [];
  let mattersState: State = 'loading';
  let now = Date.now();
  let mounted = false;

  async function loadChats(): Promise<void> {
    try {
      const page = await chatsApi.listChats({ limit: HOME_CHATS_LIMIT });
      if (!mounted) return;
      chats = page.items.slice(0, HOME_CHATS_LIMIT);
      chatsState = 'ready';
    } catch (e) {
      console.error('lq-ai: Home could not load chats', e);
      if (mounted) chatsState = 'error';
    }
  }

  async function loadMatters(): Promise<void> {
    try {
      const all = await projectsApi.listProjects({ archived: false });
      if (!mounted) return;
      matters = recentlyUpdatedMatters(all);
      mattersState = 'ready';
    } catch (e) {
      console.error('lq-ai: Home could not load matters', e);
      if (mounted) mattersState = 'error';
    }
  }

  onMount(() => {
    mounted = true;
    now = Date.now();
    void loadMatters();
    void loadChats();
    return () => {
      mounted = false;
    };
  });
</script>

<div
  class="lq-home-recent"
  data-testid="lq-ai-recent-activity"
  aria-busy={chatsState === 'loading' || mattersState === 'loading'}
>
  <HomeRecentMatters state={mattersState} {matters} {now} />
  <HomeRecentChats state={chatsState} {chats} {now} />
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
  .lq-home-recent :global(.lq-sr) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
