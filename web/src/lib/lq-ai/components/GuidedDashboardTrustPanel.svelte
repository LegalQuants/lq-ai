<script lang="ts">
  /**
   * Home's one data line (board #03, C23), in place of the boxed "Your data" panel. It says where
   * the deployment runs and that audit is on, and no more than the panel said: nothing about
   * where prompts go (a configured cloud provider tier may send them out) and no tier, since no
   * tier is called "default". Trust & Privacy has the detail; the link keeps the panel's
   * destination, in the governance tone.
   */
  import LqText from './shared/LqText.svelte';
</script>

<p class="lq-home-data-line" data-testid="lq-home-data-line">
  <!-- The dot sits inside the sentence, so it never wraps onto a line of its own. -->
  <span><span class="lq-home-data-dot" aria-hidden="true"></span>Runs in your firm's stack · audit on</span>
  <LqText
    as="a"
    size="12.5"
    tone="governance"
    href="/lq-ai/trust"
    class="lq-home-data-link"
  >Trust &amp; Privacy</LqText>
</p>

<style>
  .lq-home-data-line {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    column-gap: var(--lq-space-2);
    row-gap: var(--lq-space-1);
    font-size: 12.5px;
    color: var(--lq-text-tertiary);
    text-align: center;
  }
  .lq-home-data-dot {
    /* 7 px: the board's dot; not a spacing step. */
    width: 7px;
    height: 7px;
    border-radius: var(--lq-radius-pill);
    background: var(--lq-governance);
    display: inline-block;
    margin-right: var(--lq-space-2);
    vertical-align: 1px; /* centres the 7 px dot on the 12.5 px text's x-height */
  }
  .lq-home-data-line :global(.lq-home-data-link) {
    text-decoration: none;
    border-radius: var(--lq-radius-tile);
  }
  .lq-home-data-line :global(.lq-home-data-link:hover) {
    text-decoration: underline;
  }
  .lq-home-data-line :global(.lq-home-data-link:focus-visible) {
    outline: 2px solid var(--lq-accent);
    outline-offset: 2px;
  }
</style>
