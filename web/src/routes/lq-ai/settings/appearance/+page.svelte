<script lang="ts">
	import { onMount } from 'svelte';
	import { initPreferences } from '$lib/lq-ai/stores/preferences';
	import ThemeChoiceCards from '$lib/lq-ai/components/ThemeChoiceCards.svelte';
	import {
		AUTO_ENHANCE_STORAGE_KEY,
		readAutoEnhance,
		writeAutoEnhance
	} from '$lib/lq-ai/preferences/autoEnhance';
	import {
		CAPTURE_AFFORDANCE_STORAGE_KEY,
		captureAffordanceInline,
		readCaptureAffordanceInline
	} from '$lib/lq-ai/preferences/capture-affordance';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTitle from '$lib/lq-ai/components/shared/LqTitle.svelte';

	let autoEnhance = false;
	let captureInline = true;

	onMount(() => {
		initPreferences();
		autoEnhance = readAutoEnhance();
		captureInline = readCaptureAffordanceInline();
	});

	function toggleAutoEnhance(): void {
		autoEnhance = !autoEnhance;
		writeAutoEnhance(autoEnhance);
	}

	function toggleCaptureInline(): void {
		captureInline = !captureInline;
		// Use the writable wrapper's setValue so subscribers in MessageBubble
		// (via $captureAffordanceInline auto-subscribe) see the change live —
		// the plain write* function only touches localStorage and doesn't
		// broadcast to the in-memory store. (Wave D.2 final-review fix.)
		captureAffordanceInline.setValue(captureInline);
	}
</script>

<!-- The tab row names the section, so its heading is for screen readers only (board #46). -->
<LqTitle order={2} class="sr-only">Appearance</LqTitle>

<!-- The theme first (C30), then the two options kept on this device. The committee removed
     Featured tools, Workspace layout, Trust pills and Provenance pills on 13 December 2026
     (mini-PRD Q5); their stored values are kept and no longer shown. -->
<ThemeChoiceCards />

<!--
	§7.1 — Auto-enhance on send. Frontend-only preference (localStorage,
	key=AUTO_ENHANCE_STORAGE_KEY) so it doesn't drift the backend Preferences
	contract. The send-side wiring (call enhance() before sendMessage when
	enabled) lands in v1.1+ once UX is settled for the implicit-confirm path.
-->
<div class="lq-auto-enhance lq-appearance-check">
	<LqText as="label" size="14" tone="primary" style="display: flex; gap: var(--lq-space-2); align-items: flex-start;">
		<input
			type="checkbox"
			checked={autoEnhance}
			on:change={toggleAutoEnhance}
			data-testid="lq-ai-auto-enhance-toggle"
		/>
		<span>
			<strong>Auto-enhance prompts on send</strong>
			<span style="display: block; color: var(--lq-text-secondary); font-size: 12px;">
				Run Enhance Prompt automatically before each send (preview-and-confirm UX
				ships in v1.1+; setting is stored locally).
			</span>
		</span>
	</LqText>
</div>

<!--
	Wave D.2 — Capture-as-skill affordance placement. Frontend-only preference
	(localStorage, key=CAPTURE_AFFORDANCE_STORAGE_KEY) for the same reasons as
	auto-enhance: the server Preferences schema is a strict 5-field contract
	and adding a column would require an OpenAPI update + migration churn for
	a per-device UX preference with no audit/policy implications. See Task 5.1
	(commits 8ce9897 + 64ab0d9) for the storage layer + MessageBubble wiring.
-->
<div class="lq-capture-affordance lq-appearance-check">
	<LqText as="label" size="14" tone="primary" style="display: flex; gap: var(--lq-space-2); align-items: flex-start;">
		<input
			type="checkbox"
			checked={captureInline}
			on:change={toggleCaptureInline}
			data-testid="lq-ai-capture-affordance-toggle"
		/>
		<span>
			<strong>Skill capture button</strong>
			<span style="display: block; color: var(--lq-text-secondary); font-size: 12px;">
				Show Capture-as-skill inline on every AI message. When off, the action
				stays in the message's overflow (More actions) menu.
			</span>
		</span>
	</LqText>
</div>

<style>
	/* Each device option sits on its own bordered card. */
	.lq-appearance-check {
		margin-bottom: var(--lq-space-5);
		padding: var(--lq-space-4);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-raised);
	}
</style>
