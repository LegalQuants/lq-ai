<script lang="ts">
	import {
		IconChevronRight,
		IconNotes,
		IconPaperclip,
		IconListDetails
	} from '@tabler/icons-svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LearnArticle from '$lib/lq-ai/components/LearnArticle.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { pageSections, sectionMap } from '$lib/lq-ai/onThisPage';
	import { USE_SECTIONS } from '$lib/lq-ai/learnSections';

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'How to use', breadcrumb: [{ label: 'Learn', href: '/lq-ai/learn' }] });

	// Each section heading and its "On this page" entry come from one list (P2.9).
	const s = sectionMap(USE_SECTIONS);
	const sections = pageSections(USE_SECTIONS);
</script>

<!--
  /lq-ai/learn/use — "How to use" feature tour.

  Sections covering the main user-facing capabilities. Each section has:
  - A heading
  - A plain-language description
  - A <details> foldout linking to the relevant source file paths, E2E
    test, and audit-log action name so a critic can verify the claim.

  File paths link to GitHub: https://github.com/LegalQuants/lq-ai/blob/main/<path>
-->

<div class="lq-learn-use-page" data-testid="lq-ai-learn-use-page">
	<LearnArticle {sections} maxWidth={800}>
	<div class="lq-learn-head">
		<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body lq-page-intro">
			A plain-language tour of the main user-facing features. Each section names the file paths
			and test that exercise the behavior described, so you can verify any claim against the source.
			The Autonomous Layer surfaces in the web app as the autonomous dashboard (<a
				href="/lq-ai/autonomous"
				class="lq-link">Autonomous</a
			>) plus an opt-in toggle in Account settings (off by default).
		</LqText>
	</div>

	<div class="lq-use-sections">

		<!-- 1 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-send">
			<h2 id={s['send'].id} class="lq-section-h">{s['send'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Type or paste into the message box and press the round send button (Enter starts a
				new line).
				Every reply is appended to the same conversation thread; you can scroll up to see
				the full history. Conversations are persisted server-side and retrievable via
				<a href="/lq-ai/chats" class="lq-link">All chats</a>. Multi-turn context is preserved
				across browser sessions.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/chats.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/chats.py</a>
						— chat CRUD and message persistence.
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-m1-final-surfaces.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-m1-final-surfaces.cy.ts</a>
						Test 1
					</p>
					<p><strong>Audit action:</strong> <code>chat.message_sent</code></p>
				</div>
			</details>
		</section>

		<!-- 2 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-skill-invoke">
			<h2 id={s['skill-invoke'].id} class="lq-section-h">{s['skill-invoke'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Select a regular chat model. In the message box, start a line with <code>/</code>
				followed by a skill alias, such as <code>/nda-review</code>. Choose a matching skill
				in the picker and press Enter to attach it. The picker is unavailable with
				<strong>New harness</strong> selected. When you send the message, the gateway adds
				the skill's instructions and reference files to the system prompt that goes to the model (files in
				a skill's <code>references/</code> folder are only listed there, by name). The receipts
				drawer names the skills applied; it does not show the assembled prompt. Starter skills include
				NDA Review, MSA Review — SaaS, MSA Review — Commercial Purchase,
				DPA Checklist Review, Vendor Privacy Policy First Pass, Contract QA,
				Action Items from Client Alert, Comms Improver, Enhance Prompt (an optional
					prompt-rewriting pre-step), and Skill Creator (a meta-skill for building new skills).
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/src/lib/lq-ai/components/SlashPopover.svelte" class="lq-link" target="_blank" rel="noopener noreferrer">web/src/lib/lq-ai/components/SlashPopover.svelte</a>
						— slash picker UI.
					</p>
					<p><strong>Skills corpus:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/skills/" class="lq-link" target="_blank" rel="noopener noreferrer">skills/</a>
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d2-skill-creator.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d2-skill-creator.cy.ts</a>
						Test 4
					</p>
					<p><strong>Audit action:</strong> <code>chat.message_sent</code>, whose details list the skills applied</p>
				</div>
			</details>
		</section>

		<!-- 3 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-capture">
			<h2 id={s['capture'].id} class="lq-section-h">{s['capture'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Under a reply from the assistant, the <strong>Capture as skill</strong> button
				(<IconNotes size={14} stroke={1.75} aria-hidden="true" />) opens a small window titled
				<strong>Capture as a skill</strong>, with a name, slug, description and body filled in
				from the reply; the body is the reply itself. (Appearance settings can move the button
				into the reply’s ⋯ menu.) Change what you like, then press <strong>Save</strong> to
				create a personal skill and open its page. It is listed in
				<a href="/lq-ai/skills" class="lq-link">Skills</a>. To find it in chat, select a regular
				model and start a line in the message box with <code>/</code> followed by the first
				few characters of its slug. The picker is unavailable with <strong>New harness</strong>
				selected. To add a slash alias or tags before saving, press <strong>Edit in wizard</strong>.
				The Skill Wizard opens with the same content, and the skill is created only when you select
				<strong>Create skill</strong> there. This is the fastest path from "that response was
				useful" to "I can reproduce it on demand."
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/src/lib/lq-ai/components/CaptureSkillModal.svelte" class="lq-link" target="_blank" rel="noopener noreferrer">web/src/lib/lq-ai/components/CaptureSkillModal.svelte</a>
						— the capture window, with its Save and Edit in wizard actions.
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d2-skill-creator.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d2-skill-creator.cy.ts</a>
						Test 1
					</p>
					<p><strong>Audit action:</strong> <code>user_skill.created</code></p>
				</div>
			</details>
		</section>

		<!-- 4 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-fork">
			<h2 id={s['fork'].id} class="lq-section-h">{s['fork'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				On a skill’s page, choose <strong>More actions</strong> → <strong>Fork as my own</strong>
				to open a prefilled wizard. You can edit the instructions (or a table skill’s
				columns), rename the slug or add a slash alias. Select <strong>Create skill</strong>
				to save your personal copy. Your copy has its own version history, and your changes
				leave the original skill untouched.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/user_skills.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/user_skills.py</a>
						— saves your copy and records which skill it was forked from.
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d2-skill-creator.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d2-skill-creator.cy.ts</a>
						Test 3
					</p>
					<p><strong>Audit action:</strong> <code>user_skill.created</code></p>
				</div>
			</details>
		</section>

		<!-- 5 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-wizard">
			<h2 id={s['wizard'].id} class="lq-section-h">{s['wizard'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Navigate to <a href="/lq-ai/skills" class="lq-link">Skills</a> and press
				<strong>New skill</strong>. The Skill Wizard has four sections:
				<strong>What does this skill do?</strong> (display name, slug and description),
				<strong>When should it run?</strong> (an optional slash alias and tags),
				<strong>What does it produce?</strong> (a prose body of instructions, or the columns
				of a table skill) and <strong>Try it out</strong>, an optional sandbox for prose
				skills that table skills do not have. The version number sits under Advanced.
			</LqText>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				<strong>Create skill</strong> is enabled once you have a display name, a slug, a
				description and either a body or at least one column. It saves a personal skill to
				your skills. You can call a prose skill with <code>/</code> in the message box or
				attach it from the skill picker; a table skill runs from Tabular Review.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/src/lib/lq-ai/components/SkillWizard.svelte" class="lq-link" target="_blank" rel="noopener noreferrer">web/src/lib/lq-ai/components/SkillWizard.svelte</a>
					</p>
					<p><strong>Schema spec:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/docs/skill-authoring-guide.md" class="lq-link" target="_blank" rel="noopener noreferrer">docs/skill-authoring-guide.md</a>
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d2-skill-creator.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d2-skill-creator.cy.ts</a>
						Test 2
					</p>
					<p><strong>Audit action:</strong> <code>user_skill.created</code></p>
				</div>
			</details>
		</section>

		<!-- 6 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-kb">
			<h2 id={s['kb'].id} class="lq-section-h">{s['kb'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				In a chat that belongs to a matter, press the <strong>Attach knowledge base</strong>
				button (<IconPaperclip size={14} stroke={1.75} aria-hidden="true" />) in the message box
				to open the KB attach modal and pick one or more. They are attached to the matter: each
				message in your chats there retrieves relevant chunks via hybrid retrieval (vector
				similarity + full-text search) and adds them to the model context. A chat searches only
				its owner’s knowledge bases, so colleagues on a shared matter get nothing from yours.
				With New harness as the model, the button is hidden. A run can still search your
				attached knowledge bases as it works, but not automatically for each message. Chats
				outside a matter have no button.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/knowledge_bases.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/knowledge_bases.py</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/pipeline/ingest.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/pipeline/ingest.py</a>
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d1-power-features.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d1-power-features.cy.ts</a>
						Test 2
					</p>
					<p><strong>Audit action:</strong> <code>project.knowledge_base_attached</code></p>
				</div>
			</details>
		</section>

		<!-- 7 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-saved-prompts">
			<h2 id={s['saved-prompts'].id} class="lq-section-h">{s['saved-prompts'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				<a href="/lq-ai/saved-prompts" class="lq-link">Saved prompts</a> is a personal
				library of reusable prompt fragments — shorter than a full skill, longer than typing
				the same thing every time. Press <strong>Use in chat</strong> on any saved prompt to
				start a new chat (outside any matter) with its text in the message box, unsent. In any chat you can also insert one from
				the message box: press <strong>+</strong>, then <strong>Insert a saved prompt</strong>. Prompt text is carried via sessionStorage, not a URL
				parameter, so it stays out of server logs and browser history.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/saved_prompts.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/saved_prompts.py</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/src/routes/lq-ai/(customise)/saved-prompts/+page.svelte" class="lq-link" target="_blank" rel="noopener noreferrer">web/src/routes/lq-ai/(customise)/saved-prompts/+page.svelte</a>
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-m1-final-surfaces.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-m1-final-surfaces.cy.ts</a>
						Test 1
					</p>
				</div>
			</details>
		</section>

		<!-- 8 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-receipts">
			<h2 id={s['receipts'].id} class="lq-section-h">{s['receipts'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Each chat has a receipts record. Press the <strong>Toggle receipts</strong> button
				(<IconListDetails size={14} stroke={1.75} aria-hidden="true" />)
				in the message box to open the receipts drawer. It lists events in time order: messages;
				calls to a model provider, with the provider, model and tier; skills applied, by name
				and, when recorded, how they were attached (for example “via slash command”);
				knowledge-base retrievals; audited actions; and refusals. Select an entry to see its
				details, such as token counts. The assembled prompt is not shown. The drawer is
				read-only: it offers no way to edit or delete an entry.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/chat_receipts.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/chat_receipts.py</a>
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d1-power-features.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d1-power-features.cy.ts</a>
						Test 4;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-m1-final-surfaces.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">wave-m1-final-surfaces.cy.ts</a>
						Test 3
					</p>
				</div>
			</details>
		</section>

		<!-- 9 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-tier">
			<h2 id={s['tier'].id} class="lq-section-h">{s['tier'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				When a matter is flagged as privileged, the Inference Gateway enforces a tier floor.
				Requests below that floor are refused with a clear explanation — not a generic error.
				Admins can issue a just-in-time override for a specific session; the override is
				logged as an admin action and visible in the audit log. The tier system has five
				levels (Tiers 1–5); Tier 1 is a local Ollama model that never makes an outbound
				call.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/tier_floor.py" class="lq-link" target="_blank" rel="noopener noreferrer">gateway/app/tier_floor.py</a>
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/wave-d1-power-features.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/wave-d1-power-features.cy.ts</a>
						Test 3 + Test 5
					</p>
					<p><strong>Audit action:</strong> <code>inference.tier_floor_overridden</code></p>
				</div>
			</details>
		</section>

		<!-- 10 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-gdpr">
			<h2 id={s['gdpr'].id} class="lq-section-h">{s['gdpr'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				In Account settings, select <strong>Export my data</strong> to request a ZIP of your
				profile, chats and messages, matters, personal skills, knowledge base metadata, audit
				log entries and other records. The ZIP excludes some of what the server stores about
				you, such as saved prompts, team skills and playbooks.
			</LqText>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				The export tries to copy each active upload. <strong>Even a completed export can be
				missing the contents of a file.</strong> For new exports, Account settings names
				any files that could not be copied, and the ZIP’s <code>README.md</code> lists them too.
				Older exports may have no list even if files are missing. The export expires after
				seven days. If you reopen Account settings after that, you’ll no longer see the file
				names or download link.
			</LqText>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Before requesting account deletion, check the ZIP’s <code>files/</code> folder for
				names ending in <code>__MISSING.txt</code>. Each marker identifies an upload the
				export could not copy. Make sure you have a copy of every file you need before you proceed.
			</LqText>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Requesting account deletion revokes your sign-in sessions and starts a waiting period
				(30 days unless your deployment sets another). During that time, you can sign in and
				select <strong>Cancel deletion</strong> in Account settings. After the waiting period,
				a daily job deletes your account along with your chats, matters,
				files and knowledge bases, and keeps audit log entries. If other people share your
				matter data, the job deletes nothing until that data is reassigned. Completion is
				written to the worker's log, not to the audit log.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/workers/user_export.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/workers/user_export.py</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/workers/user_deletion.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/workers/user_deletion.py</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/users.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/users.py</a>
					</p>
					<p><strong>Audit action:</strong> <code>user.export_requested</code>, <code>user.deletion_scheduled</code></p>
				</div>
			</details>
		</section>

		<!-- 11 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-citations">
			<h2 id={s['citations'].id} class="lq-section-h">{s['citations'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				When a model reply quotes a source in the form <code>"&lt;quote&gt;" (Source: [N])</code>,
				the Citation Engine verifies each quote against the cited source before it counts. Verified
				quotes render as a green chip in the chat message; quotes the model emitted but that could
				not be matched render as a grey <code>[unverified]</code> chip. There are four chip states —
				verified by exact match, verified by tolerant match, verified by paraphrase judge, and
				unverified — so you see not just whether a citation checked out but how strong the match was.
				Click a verified chip to jump to the matched span in the source.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/citation/verification.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/citation/verification.py</a>
						— four-stage cascade;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/src/lib/lq-ai/components/M2Citations.svelte" class="lq-link" target="_blank" rel="noopener noreferrer">web/src/lib/lq-ai/components/M2Citations.svelte</a>
						— chip rendering.
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/m2-c2-citation-states.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/m2-c2-citation-states.cy.ts</a>
					</p>
				</div>
			</details>
		</section>

		<!-- 12 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-playbooks">
			<h2 id={s['playbooks'].id} class="lq-section-h">{s['playbooks'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				A playbook codifies your organization's standard positions on common contract issues. From
				<a href="/lq-ai/playbooks" class="lq-link">Playbooks</a>, pick a playbook, choose the document
				to review, preview the cost, and run it. Execution walks each position through a four-node
				cascade — retrieve the matching clause, classify it against your standard, draft a redline
				where it deviates, and compile the result. Each position lands on one of four verdicts so you
				can triage at a glance. Completed runs are saved and re-openable from
				<a href="/lq-ai/playbook-executions" class="lq-link">playbook executions</a>.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/playbooks/nodes.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/playbooks/nodes.py</a>
						— cascade nodes;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/playbooks.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/playbooks.py</a>
						— endpoints.
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/m3-a4-playbook-execution.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/m3-a4-playbook-execution.cy.ts</a>
					</p>
					<p><strong>Audit action:</strong> <code>playbook.created</code>, <code>playbook.updated</code>, <code>playbook.deleted</code></p>
				</div>
			</details>
		</section>

		<!-- 13 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-tabular">
			<h2 id={s['tabular'].id} class="lq-section-h">{s['tabular'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Tabular Review asks the same set of questions across a set of documents and lays the answers
				out in a grid — one row per document, one column per question. From
				<a href="/lq-ai/tabular" class="lq-link">Tabular</a>, a four-step wizard collects the
				documents, the questions, and a cost preview, then runs the extraction. Select an answer
				to see its question and, when available, its source passage on the right.
				Finished grids export to XLSX or CSV.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/tabular/nodes.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/tabular/nodes.py</a>
						— extraction nodes;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/tabular.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/tabular.py</a>
						— endpoints + export.
					</p>
					<p><strong>E2E test:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/m3-c-tabular-review.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/m3-c-tabular-review.cy.ts</a>
					</p>
					<p><strong>Audit action:</strong> <code>tabular.execution_started</code>, <code>tabular.execution_exported</code></p>
				</div>
			</details>
		</section>

		<!-- 14 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-word-addin">
			<h2 id={s['word-addin'].id} class="lq-section-h">{s['word-addin'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				If your administrator has enabled the experimental Word bundle, open LQ.AI from
				Word’s Home ribbon. Choose <strong>Sign in to LQ.AI</strong>, sign in through the
				app and check the account before choosing <strong>Continue to Word</strong>.
				Enter passwords and verification codes only in the app’s sign-in window.
				If document access pauses, choose <strong>Try again</strong> to verify your account.
				Review any pending edits before continuing.
				Ask a question or type
				<kbd>/</kbd> to choose a skill. Each message sends text from across the document,
				markers for tracked changes, available comments and recent chat to LQ.AI. Selecting
				or pasting text guides the request without limiting what is sent.
			</LqText>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Check the proposed edits. Choose <strong>Apply</strong> for the changes you want,
				then accept or reject the tracked changes in Word. Older bundles open the web app
				instead. Playbooks still run in the web app.
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/word_addin.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/word_addin.py</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/docs/word-addin.md" class="lq-link" target="_blank" rel="noopener noreferrer">docs/word-addin.md</a>
					</p>
					<p><strong>Word sign-in dialog test</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/m3-b2-word-addin-oauth.cy.ts" class="lq-link" target="_blank" rel="noopener noreferrer">web/cypress/e2e/m3-b2-word-addin-oauth.cy.ts</a>
					</p>
				</div>
			</details>
		</section>

		<!-- 15 -->
		<section class="lq-use-section" data-testid="lq-ai-learn-use-section-intake-bridges">
			<h2 id={s['intake-bridges'].id} class="lq-section-h">{s['intake-bridges'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-use-body">
				Intake bridges let a legal team take in requests from Slack and Microsoft Teams. This is an
				admin-facing surface: from <a href="/lq-ai/admin/intake-bridges" class="lq-link">Intake bridges</a> in Admin, an
				administrator connects a workspace over OAuth, lists the configured
				bridges, and soft-deletes ones that are no longer needed. The bridge services run as separate
				deployments. Honest state: the admin shell and backend persistence have shipped; end-to-end
				OAuth against live Slack and Teams workspaces is not yet validated in CI (DE-312).
			</LqText>
			<details class="lq-verify">
				<summary class="lq-verify-summary"
					><IconChevronRight size={14} stroke={2} class="lq-verify-chevron" aria-hidden="true" />Dig deeper and verify</summary
				>
				<div class="lq-verify-body">
					<p><strong>Source:</strong>
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/admin_intake_bridges.py" class="lq-link" target="_blank" rel="noopener noreferrer">api/app/api/admin_intake_bridges.py</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/slack-bridge/" class="lq-link" target="_blank" rel="noopener noreferrer">slack-bridge/</a>;
						<a href="https://github.com/LegalQuants/lq-ai/blob/main/teams-bridge/" class="lq-link" target="_blank" rel="noopener noreferrer">teams-bridge/</a>
					</p>
				</div>
			</details>
		</section>

	</div>

	<footer class="lq-use-footer">
		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-use-body">
			<a href="/lq-ai/learn/how" class="lq-link">Want to see how this all fits together?</a>
			— Interactive playgrounds that show the system from request to response.
		</LqText>
		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-use-body">
			For the full shipped/deferred capability catalog, read
			<a href="https://github.com/LegalQuants/lq-ai/blob/main/docs/HONEST-STATE.md" class="lq-link" target="_blank" rel="noopener noreferrer">docs/HONEST-STATE.md</a>.
		</LqText>
	</footer>
	</LearnArticle>
</div>

<style>
	.lq-learn-use-page {
		padding: var(--lq-space-6);
	}

	.lq-learn-use-page :global(.lq-inline-icon) {
		vertical-align: -0.125em;
	}

	.lq-learn-head {
		margin-bottom: var(--lq-space-6);
	}

	.lq-learn-head :global(.lq-page-intro) {
		margin-top: var(--lq-space-2);
		max-width: 64ch;
		line-height: 1.6;
	}

	.lq-use-sections {
		display: flex;
		flex-direction: column;
		gap: 0;
	}

	.lq-use-section {
		padding: var(--lq-space-6) 0;
		border-bottom: 1px solid var(--lq-border);
	}

	.lq-use-section:last-child {
		border-bottom: none;
	}

	.lq-section-h {
		font-size: 16px;
		font-weight: 600;
		color: var(--lq-text);
		margin: 0 0 var(--lq-space-3) 0;
	}

	.lq-learn-use-page :global(.lq-use-body) {
		margin: 0 0 var(--lq-space-3) 0;
	}

	.lq-link {
		color: var(--lq-accent);
		text-decoration: underline;
	}

	.lq-link:hover {
		opacity: 0.8;
	}

	code {
		background: var(--lq-inset);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-sm);
		padding: 1px 5px;
		font-size: 12px;
		font-family: monospace;
	}

	.lq-verify {
		margin-top: var(--lq-space-3);
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-2);
	}

	.lq-verify-summary {
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-1);
		/* 32 px: the pill height on board #23, also a comfortable touch target. */
		min-height: 32px;
		box-sizing: border-box;
		padding: 0 var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		cursor: pointer;
		font-size: 13px;
		font-weight: 500;
		color: var(--lq-text);
		list-style: none;
		user-select: none;
	}

	.lq-verify-summary::-webkit-details-marker {
		display: none;
	}

	.lq-verify-summary :global(.lq-verify-chevron) {
		flex-shrink: 0;
		transition: transform 120ms ease;
	}

	details[open] .lq-verify-summary :global(.lq-verify-chevron) {
		transform: rotate(90deg);
	}

	@media (prefers-reduced-motion: reduce) {
		.lq-verify-summary :global(.lq-verify-chevron) {
			transition: none;
		}
	}

	.lq-verify-summary:hover {
		background: var(--lq-surface-hover);
	}

	.lq-verify-summary:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.lq-verify-body {
		align-self: stretch;
		padding: var(--lq-space-3);
		background: var(--lq-canvas);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		overflow-wrap: anywhere;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}

	.lq-verify-body p {
		margin: 0;
		font-size: 13px;
		color: var(--lq-text-secondary);
		line-height: 1.5;
	}

	.lq-use-footer {
		padding: var(--lq-space-6) 0;
		border-top: 1px solid var(--lq-border);
		margin-top: var(--lq-space-4);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
	}
</style>
