<script lang="ts">
  /**
   * Home's greeting (boards #03 and #02). Home has no page header (its board draws none), so the
   * greeting is the page's one h1, at 26 px (ruled 11 November; ADR 0045 §4). The date is a
   * `<time>` with the full date as its value.
   */
  import { auth } from '$lib/lq-ai/auth/store';
  import LqTitle from './shared/LqTitle.svelte';
  import { homeDateLabel, homeDateValue } from '../home/home';

  /** Today; a prop so a server render can fix it. */
  export let now: Date = new Date();

  $: user = $auth.user;
  $: displayName = user?.display_name || user?.email || 'there';
</script>

<header class="lq-home-welcome">
  <LqTitle order={1} size="26" weight="semibold" tone="primary" class="lq-home-greeting"
    >Welcome back, {displayName}</LqTitle
  >
  <time class="lq-home-date" datetime={homeDateValue(now)}>{homeDateLabel(now)}</time>
</header>

<style>
  .lq-home-welcome {
    max-width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--lq-space-1);
    text-align: center;
  }
  .lq-home-welcome :global(.lq-home-greeting) {
    letter-spacing: -0.02em;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .lq-home-date {
    font-size: 14px;
    color: var(--lq-text-tertiary);
  }
</style>
