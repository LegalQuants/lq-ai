<script context="module" lang="ts">
  import type { Project } from '$lib/lq-ai/types';

  export type TierFloor = 1 | 2 | 3 | 4 | 5;

  export interface MetadataFields {
    name: string;
    description: string;
    privileged: boolean;
    minimum_inference_tier: TierFloor | null;
  }

  export interface MetadataValidation {
    valid: boolean;
    nameError: string | null;
    tierError: string | null;
  }

  export function validateMetadata(fields: MetadataFields): MetadataValidation {
    let nameError: string | null = null;
    let tierError: string | null = null;

    if (!fields.name.trim()) {
      nameError = 'Matter name is required.';
    } else if (fields.name.trim().length > 200) {
      nameError = 'Matter name must be 200 characters or fewer.';
    }

    if (fields.privileged && fields.minimum_inference_tier === null) {
      tierError = 'Privileged matters require a minimum tier floor.';
    }

    return {
      valid: nameError === null && tierError === null,
      nameError,
      tierError
    };
  }

  /**
   * The body of the archive request. The api's `ProjectUpdateRequest` takes `archived` and
   * forbids unknown fields, so the `archived_at` this used to send was refused with a 422 and
   * no matter could be archived from the web.
   */
  export const ARCHIVE_MATTER_PATCH = { archived: true } as const;

  /** Whether a (non-archived) matter can be archived. Always true — exposed for testing. */
  export function canArchive(matter: Project): boolean {
    return !matter.archived_at;
  }
</script>

<script lang="ts">
  /**
   * The matter page's title block (interface redesign P2.3; C22; boards #07 and #08): the name
   * with "Edit details" and the ⋯ menu beside it, "slug · updated <date>", the description and the
   * governance marks (Privileged with its lock, the tier floor, Archived). "Edit details" opens the
   * same form as before (name, description, privilege, minimum tier) and saves with the same
   * PATCH; Archive moved from a button with an inline confirmation into the ⋯ menu, where it
   * confirms (C29) and sends the same archive request.
   */
  import { tick } from 'svelte';
  import { projectsApi } from '$lib/lq-ai/api';
  import TrustPill from './TrustPill.svelte';
  import LqText from './shared/LqText.svelte';
  import LqTitle from './shared/LqTitle.svelte';
  import LqRowMenu from './shared/LqRowMenu.svelte';
  import type { LqRowMenuItem } from './shared/types';
  import { listDate } from '../lists/updated';
  import { matterActionFailure } from '../matters/mattersList';

  export let matter: Project;
  export let onMatterUpdate: (next: Project) => void = () => {};
  export let onMatterArchived: () => void = () => {};

  // View/edit state
  let editing = false;

  // Edit form state (initialised when entering edit mode)
  let editName = '';
  let editDescription = '';
  let editPrivileged = false;
  let editTierFloor: TierFloor | null = null;

  // Submission state
  let saving = false;
  let saveError: string | null = null;
  let nameError: string | null = null;
  let tierError: string | null = null;

  // Archive state (the confirmation is the ⋯ menu's own)
  let archiving = false;
  let archiveError: string | null = null;

  let editButton: HTMLButtonElement | null = null;
  async function focusEditButton() {
    await tick();
    editButton?.focus();
  }

  async function enterEdit() {
    editName = matter.name;
    editDescription = matter.description ?? '';
    editPrivileged = matter.privileged;
    editTierFloor = matter.minimum_inference_tier ?? null;
    saveError = null;
    nameError = null;
    tierError = null;
    editing = true;
    await tick();
    document.getElementById('mrm-name')?.focus();
  }

  function cancelEdit() {
    editing = false;
    saveError = null;
    nameError = null;
    tierError = null;
    void focusEditButton();
  }

  async function save() {
    nameError = null;
    tierError = null;
    saveError = null;

    const result = validateMetadata({
      name: editName,
      description: editDescription,
      privileged: editPrivileged,
      minimum_inference_tier: editTierFloor
    });
    nameError = result.nameError;
    tierError = result.tierError;
    if (!result.valid) return;

    saving = true;
    try {
      const updated = await projectsApi.patchProject(matter.id, {
        name: editName.trim(),
        description: editDescription.trim() || undefined,
        privileged: editPrivileged,
        minimum_inference_tier: editTierFloor ?? undefined
      });
      onMatterUpdate(updated);
      editing = false;
      void focusEditButton();
    } catch (e) {
      saveError = matterActionFailure(e, 'edit', matter.caller_access);
    } finally {
      saving = false;
    }
  }

  async function confirmArchive() {
    archiveError = null;
    archiving = true;
    try {
      await projectsApi.patchProject(matter.id, ARCHIVE_MATTER_PATCH);
      onMatterArchived();
    } catch (e) {
      archiveError = matterActionFailure(e, 'archive', matter.caller_access);
      archiving = false;
    }
  }

  $: menuItems = [
    {
      id: 'archive',
      label: archiving ? 'Archiving…' : 'Archive',
      destructive: true,
      disabled: archiving,
      confirmTitle: 'Archive this matter? Chats inside keep their link to it.',
      confirmLabel: 'Archive',
      onSelect: () => void confirmArchive()
    }
  ] satisfies LqRowMenuItem[];
  // Read when the page loads; "updated" uses the year only when it is not this one.
  const now = Date.now();
  $: updatedLabel = listDate(matter.updated_at, now);

  // Reactive: hide tier floor when privileged is turned off in edit mode
  $: if (!editPrivileged) editTierFloor = null;

  // Under PRD §1.5.2, lower tier number = stronger security.
  // "Tier N or stronger" means the floor is N; tiers 1..N are all allowed.
  $: tierLabel = matter.minimum_inference_tier != null
    ? (matter.minimum_inference_tier === 1 ? 'Tier 1 only' : `Tier ${matter.minimum_inference_tier} or stronger`)
    : null;
  $: isArchived = !!matter.archived_at;

  const TIER_OPTIONS: { value: TierFloor; label: string }[] = [
    { value: 1, label: 'Tier 1 only (local / air-gapped)' },
    { value: 2, label: 'Tier 2 or stronger' },
    { value: 3, label: 'Tier 3 or stronger' },
    { value: 4, label: 'Tier 4 or stronger' },
    { value: 5, label: 'Tier 5 (any tier)' }
  ];
</script>

<section class="mrm-section" data-testid="matter-rail-metadata">
  {#if !editing}
    <div class="mrm-header">
      <LqTitle order={2} size="24" weight="semibold" tone="primary" class="mrm-title">{matter.name}</LqTitle>
      {#if !isArchived}
        <span class="mrm-actions">
          <button
            type="button"
            class="mrm-btn-edit"
            bind:this={editButton}
            on:click={enterEdit}
            aria-label="Edit details of {matter.name}"
            data-testid="matter-edit-details"
          >
            Edit details
          </button>
          {#if canArchive(matter)}
            <LqRowMenu
              items={menuItems}
              subject={matter.name}
              aria-label="More actions, including archive"
              data-testid="matter-more-actions"
            />
          {/if}
        </span>
      {/if}
    </div>

    <LqText as="p" size="12.5" tone="tertiary" class="mrm-slug">
      <span title="Matter ID">{matter.slug}</span>{#if updatedLabel}{' · updated '}<time
          datetime={matter.updated_at}>{updatedLabel}</time
        >{/if}
    </LqText>

    {#if matter.description}
      <LqText as="p" size="14" tone="secondary" class="mrm-description">{matter.description}</LqText>
    {/if}

    {#if matter.privileged || tierLabel || isArchived}
      <div class="mrm-badges">
        {#if matter.privileged}
          <TrustPill variant="secure" tone="slate" lock label="Privileged" />
        {/if}
        {#if tierLabel}
          <TrustPill variant="tier" label={tierLabel} />
        {/if}
        {#if isArchived}
          <TrustPill variant="warn" label="Archived" />
        {/if}
      </div>
    {/if}

    {#if archiveError}
      <p class="mrm-error" role="alert">{archiveError}</p>
    {/if}
  {:else}
    <!-- Edit mode -->
    <LqTitle order={2} size="16" weight="semibold" tone="primary" class="mrm-title">
      Edit details of {matter.name}
    </LqTitle>
    <form class="mrm-form" on:submit|preventDefault={save} novalidate>
      <div class="mrm-field">
        <label class="mrm-label" for="mrm-name">Matter name <span class="mrm-required" aria-hidden="true">*</span></label>
        <input
          id="mrm-name"
          type="text"
          bind:value={editName}
          class="mrm-input"
          class:mrm-input--error={!!nameError}
          maxlength="200"
          required
          disabled={saving}
          aria-describedby={nameError ? 'mrm-name-error' : undefined}
        />
        {#if nameError}
          <p id="mrm-name-error" class="mrm-field-error" role="alert">{nameError}</p>
        {/if}
      </div>

      <div class="mrm-field">
        <label class="mrm-label" for="mrm-description">Description <span class="mrm-optional">(optional)</span></label>
        <textarea
          id="mrm-description"
          bind:value={editDescription}
          class="mrm-textarea"
          rows="3"
          maxlength="2000"
          disabled={saving}
        ></textarea>
      </div>

      <div class="mrm-field mrm-field--inline">
        <input
          id="mrm-privileged"
          type="checkbox"
          bind:checked={editPrivileged}
          disabled={saving}
        />
        <label class="mrm-label mrm-label--checkbox" for="mrm-privileged">
          Attorney-client privileged
        </label>
      </div>

      {#if editPrivileged}
        <div class="mrm-field">
          <label class="mrm-label" for="mrm-tier">
            Minimum inference tier <span class="mrm-required" aria-hidden="true">*</span>
          </label>
          <select
            id="mrm-tier"
            class="mrm-select"
            class:mrm-input--error={!!tierError}
            bind:value={editTierFloor}
            disabled={saving}
            aria-describedby={tierError ? 'mrm-tier-error' : undefined}
          >
            <option value={null}>(none)</option>
            {#each TIER_OPTIONS as opt}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
          {#if tierError}
            <p id="mrm-tier-error" class="mrm-field-error" role="alert">{tierError}</p>
          {/if}
        </div>
      {/if}

      {#if saveError}
        <p class="mrm-error" role="alert">{saveError}</p>
      {/if}

      <div class="mrm-form-actions">
        <button type="button" class="mrm-btn-cancel" on:click={cancelEdit} disabled={saving}>
          Cancel
        </button>
        <button type="submit" class="mrm-btn-save" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  {/if}
</section>

<style>
  @import '$lib/lq-ai/styles/practice.css';

  .mrm-section {
    display: flex;
    flex-direction: column;
    gap: var(--lq-space-2);
    min-width: 0;
  }

  .mrm-header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--lq-space-2) var(--lq-space-3);
  }

  .mrm-section :global(.mrm-title) {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .mrm-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--lq-space-1);
  }

  .mrm-section :global(.mrm-slug) {
    margin: 0;
  }

  .mrm-section :global(.mrm-description) {
    margin: 0;
  }

  .mrm-badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lq-space-2);
    margin-top: var(--lq-space-1);
  }

  /* Edit details: an outlined pill beside the title (board #07). */
  .mrm-btn-edit {
    font-size: 13px;
    font-weight: 500;
    color: var(--lq-text);
    background: transparent;
    border: 1px solid var(--lq-border);
    border-radius: var(--lq-radius-pill);
    padding: 4px 12px;
    cursor: pointer;
    white-space: nowrap;
  }

  .mrm-btn-edit:hover {
    background: var(--lq-inset);
  }

  .mrm-btn-edit:focus-visible {
    outline: 2px solid var(--lq-accent);
    outline-offset: 2px;
  }

  /* Form */
  .mrm-form {
    display: flex;
    flex-direction: column;
    gap: var(--lq-space-3);
  }

  .mrm-field {
    display: flex;
    flex-direction: column;
    gap: var(--lq-space-1);
  }

  .mrm-field--inline {
    flex-direction: row;
    align-items: center;
    gap: var(--lq-space-2);
  }

  .mrm-label {
    font-size: 13px;
    font-weight: 500;
    color: var(--lq-text);
  }

  .mrm-label--checkbox {
    cursor: pointer;
  }

  .mrm-required {
    color: var(--lq-error);
    margin-left: 2px;
  }

  .mrm-optional {
    font-weight: 400;
    color: var(--lq-text-tertiary);
    font-size: 12px;
  }

  .mrm-input,
  .mrm-textarea,
  .mrm-select {
    background: var(--lq-inset);
    border: 1px solid var(--lq-border-strong);
    border-radius: var(--lq-radius-input);
    padding: var(--lq-space-2) var(--lq-space-3);
    font-size: 13px;
    color: var(--lq-text);
    width: 100%;
    box-sizing: border-box;
    transition: border-color 0.15s ease;
  }

  .mrm-input:focus,
  .mrm-textarea:focus,
  .mrm-select:focus {
    outline: none;
    border-color: var(--lq-accent);
    box-shadow: 0 0 0 2px var(--lq-accent-soft);
  }

  .mrm-input--error {
    border-color: var(--lq-error);
  }

  .mrm-textarea {
    resize: vertical;
    min-height: 70px;
  }

  .mrm-field-error {
    font-size: 12px;
    color: var(--lq-error);
    margin: 0;
  }

  .mrm-error {
    font-size: 13px;
    color: var(--lq-error);
    background: var(--lq-error-soft);
    border: 1px solid var(--lq-error-border);
    border-radius: var(--lq-radius-input);
    padding: var(--lq-space-2) var(--lq-space-3);
    margin: 0;
  }

  .mrm-form-actions {
    display: flex;
    gap: var(--lq-space-2);
    justify-content: flex-end;
    padding-top: var(--lq-space-2);
    border-top: 1px solid var(--lq-border);
  }

  .mrm-btn-save {
    font-size: 13px;
    font-weight: 500;
    background: var(--lq-accent);
    color: var(--lq-on-accent);
    border: 0;
    border-radius: var(--lq-radius-pill);
    padding: var(--lq-space-1) var(--lq-space-4);
    cursor: pointer;
  }

  .mrm-btn-save:hover:not(:disabled) {
    opacity: 0.85;
  }

  .mrm-btn-save:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .mrm-btn-save:focus-visible {
    outline: 2px solid var(--lq-accent);
    outline-offset: 2px;
  }

  .mrm-btn-cancel {
    font-size: 13px;
    font-weight: 500;
    color: var(--lq-text-secondary);
    background: transparent;
    border: 1px solid var(--lq-border);
    border-radius: var(--lq-radius-pill);
    padding: var(--lq-space-1) var(--lq-space-3);
    cursor: pointer;
  }

  .mrm-btn-cancel:hover:not(:disabled) {
    background: var(--lq-inset);
  }

  .mrm-btn-cancel:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .mrm-btn-cancel:focus-visible {
    outline: 2px solid var(--lq-accent);
    outline-offset: 2px;
  }
</style>
