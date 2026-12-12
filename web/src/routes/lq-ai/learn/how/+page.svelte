<script lang="ts">
	import { IconExternalLink } from '@tabler/icons-svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LearnArticle from '$lib/lq-ai/components/LearnArticle.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { pageSections, sectionMap } from '$lib/lq-ai/onThisPage';
	import { HOW_SECTIONS } from '$lib/lq-ai/learnSections';

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'How it works', breadcrumb: [{ label: 'Learn', href: '/lq-ai/learn' }] });

	// Each section heading and its "On this page" entry come from one list (P2.9).
	const s = sectionMap(HOW_SECTIONS);
	const sections = pageSections(HOW_SECTIONS);
</script>

<!--
  /lq-ai/learn/how — "How it works" visualization page.

  Twenty-two interactive playground iframes in narrative order: system map →
  request lifecycle → tier system → skill composition → citation engine →
  anonymization layer → data residency → playbook cascade → tabular review →
  word add-in flow → observability trace → autonomous flow → autonomous
  primitives → KB hybrid retrieval → projects/org tiers → intake bridges →
  governed tool boundary → [fiduciary-grade cluster] authority-source
  registry → citation ledger → fiduciary gate → treatment layer → governed
  matter session flow. Each section has: a heading, a 2-3 sentence framing
  paragraph, the embedded iframe, and an "Open full-screen" link.

  Iframes load the static HTML playgrounds at /learn/playgrounds/*.html
  served directly by the web container from web/static/learn/playgrounds/.

  M2-shipped capabilities (Citation Engine 4-stage cascade, Anonymization
  Layer pre/post middleware) have dedicated playgrounds inline. The honest
  validation posture on the Anonymization Layer surfaces in-page and links
  to docs/security/anonymization.md.

  The fiduciary-grade cluster (sections 18-22, DE-365 sub-2) builds directly
  on the governed tool boundary (section 17): where authority content comes
  from (the source registry), where what was read is recorded (the citation
  ledger), how a turn's citations are verified before they render
  (the fiduciary-grade gate), what is derived from that record (the treatment
  layer), and the governed agentic session that orchestrates all four over
  the life of a matter. Each carries its own honest-state paragraph — these
  are newer, narrower-scoped surfaces than the M1-M4 capabilities above them.
-->

<div class="lq-learn-how-page" data-testid="lq-ai-learn-how-page">
	<LearnArticle {sections} maxWidth={960}>
	<div class="lq-learn-head">
		<LqText as="p" size="14" tone="primary" leading="relaxed" class="lq-page-intro">
			Twenty-two interactive surfaces. Together they tell the story of how LQ.AI works from request
			to response — the engine, its boundaries, the capability surfaces built on top, the
			governed tool boundary, and the fiduciary-grade cluster that records, verifies, and derives
			from what that boundary retrieves. Each playground links to the source files that implement
			what it shows — if a visualization makes a claim, the linked file is where you verify it.
		</LqText>
	</div>

	<div class="lq-how-sections">
		<!-- 1: System Architecture -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-architecture">
			<h2 id={s['architecture'].id} class="lq-section-h">{s['architecture'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				LQ.AI is three services: the FastAPI backend (<code>api/</code>), the Inference Gateway (<code
					>gateway/</code
				>), and the SvelteKit web frontend (<code>web/</code>). They communicate over HTTP using
				OpenAPI-defined contracts; no service shares in-process code with another. The Gateway is
				the security boundary — the only component that holds provider API keys and makes outbound
				inference calls. This map shows the service topology, the network boundaries, and the trust
				model.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/system-architecture.html"
					title="System Architecture Map"
					loading="lazy"
					data-testid="learn-playground-system-architecture"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/system-architecture.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/architecture.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/architecture.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Every interaction starts at the frontend and travels through the backend to the Gateway. The
			next playground traces that path step by step.
		</LqText>

		<!-- 2: Request Lifecycle -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-lifecycle">
			<h2 id={s['lifecycle'].id} class="lq-section-h">{s['lifecycle'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				When you press send in the message box, the message travels through at least six distinct
				processing stages before the model sees it — and through three more before the response
				reaches your screen. Each stage can add context (skill prompt, KB chunks, tier metadata),
				apply a policy check, or produce an audit record. This playground walks the full path so you
				can see where each transformation happens and which file implements it.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/request-lifecycle.html"
					title="Request Lifecycle — Lifecycle of a chat send"
					loading="lazy"
					data-testid="learn-playground-request-lifecycle"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/request-lifecycle.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/chats.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/api/chats.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/router.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">gateway/app/router.py</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			One of the Gateway's most consequential processing steps is tier enforcement — deciding
			whether the requested provider is permitted for the matter's sensitivity level. The next
			playground makes that decision legible.
		</LqText>

		<!-- 3: Tier System -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-tier">
			<h2 id={s['tier'].id} class="lq-section-h">{s['tier'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				The Gateway enforces five data-sensitivity tiers (Tier 1 = local / air-gapped, most secure;
				Tier 5 = consumer, least secure). When a request arrives, the Gateway compares the requested
				provider's tier against the matter's configured floor. A floor of Tier N means "require Tier
				N or stronger" — if the provider's tier is weaker (higher-numbered) than the floor, the
				request is refused with a structured error, not a generic 500. This playground lets you set
				a matter context and a model alias and see whether the request would pass or be refused —
				the same logic the Gateway runs at
				<a
					href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/tier_floor.py"
					class="lq-link"
					target="_blank"
					rel="noopener noreferrer">gateway/app/tier_floor.py</a
				>.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/tier-system.html"
					title="Tier System — Tier and refusal explorer"
					loading="lazy"
					data-testid="learn-playground-tier-system"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/tier-system.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/tier_floor.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">gateway/app/tier_floor.py</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			If the tier check passes, the Gateway forwards the request. But what exactly does the model
			receive? The next playground disassembles the assembled prompt so you can see each layer.
		</LqText>

		<!-- 4: Skill Composition -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-skill-composition">
			<h2 id={s['skill-composition'].id} class="lq-section-h">{s['skill-composition'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				When a skill is invoked, the final prompt the model receives is an assembly of layers: the
				skill's system prompt, any input variables resolved against the user's message, reference
				file content, KB chunks retrieved for this specific message, and the conversation history.
				This playground lets you toggle each layer on or off and watch the assembled context update
				in real time. The assembly logic lives at
				<a
					href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/pipeline/"
					class="lq-link"
					target="_blank"
					rel="noopener noreferrer">api/app/pipeline/</a
				>.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/skill-composition.html"
					title="Skill Composition — Assembled prompt explorer"
					loading="lazy"
					data-testid="learn-playground-skill-composition"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/skill-composition.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/pipeline/"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/pipeline/</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Once the model responds, the chat surface renders the output — but every citation the model
			emits has to be verified against the source before it counts. The next playground walks the
			4-stage cascade that decides which citations show up as verified, which show up as "verified
			with caveats," and which surface as unverified.
		</LqText>

		<!-- 5: Citation Engine 4-stage cascade -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-citation-engine">
			<h2 id={s['citation-engine'].id} class="lq-section-h">{s['citation-engine'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				Every <code>"&lt;quote&gt;" (Source: [N])</code> the model emits runs through a four-stage
				verification cascade: exact match → tolerant match → paraphrase judge → optional ensemble.
				The first stage to verify wins; failures cascade. A citation that misses every stage is not
				persisted — its absence is the "unverified" signal the M2-C2 UI consumes. This playground
				lets you pick or craft a (source, quote) pair and watch which stage verifies, what the
				persisted <code>verification_method</code> would be, and how the chat surface would render it.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/citation-engine-cascade.html"
					title="Citation Engine — 4-stage cascade"
					loading="lazy"
					data-testid="learn-playground-citation-engine-cascade"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/citation-engine-cascade.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/citation/verification.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/citation/verification.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/citation-engine.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/citation-engine.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The Citation Engine answers "did the model quote the source faithfully" — but a parallel
			question is "what did the model see in the first place?" The Anonymization Layer pseudonymizes
			sensitive entities before any chat content leaves the gateway and rehydrates pseudonyms on the
			return path. The next playground shows the full pipeline.
		</LqText>

		<!-- 6: Anonymization Layer pre/post middleware -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-anonymization">
			<h2 id={s['anonymization'].id} class="lq-section-h">{s['anonymization'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				The gateway's Anonymization Layer (M2-B3) is pre/post middleware that pseudonymizes detected
				entities (PERSON, ORGANIZATION, EMAIL_ADDRESS, PHONE_NUMBER, LOCATION, US_BANK_NUMBER +
				custom CASE_NUMBER and MATTER_NUMBER) before requests leave for the model provider, and
				rehydrates the pseudonyms on the response. The per-request PseudonymMapper lives in process
				memory only — never persisted, never logged, dropped on function exit. Privileged-project
				chats skip the layer entirely; retrieval-context system messages skip via <code
					>lq_ai_skip_anonymization</code
				> so source quotes reach the model intact for citation grounding. This playground walks the full
				pipeline with toggles for both skip behaviors.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest validation posture:</strong> the custom recognizers and middleware
				integration are tested; Presidio default-recognizer recall/precision on legal-document
				corpus specifically is empirically unmeasured —
				<a
					href="https://github.com/LegalQuants/lq-ai/blob/main/docs/security/anonymization.md#whats-validated-vs-whats-unvalidated"
					class="lq-link"
					target="_blank"
					rel="noopener noreferrer"
					>docs/security/anonymization.md §"What's validated vs unvalidated"</a
				>
				for the risk framing and route-to-Tier-1 guidance.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/anonymization-layer.html"
					title="Anonymization Layer — pre/post middleware"
					loading="lazy"
					data-testid="learn-playground-anonymization-layer"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/anonymization-layer.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/anonymization/"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">gateway/app/anonymization/</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/security/anonymization.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/security/anonymization.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Understanding what the model receives answers the "what" — but procurement and security teams
			also need to know where that data is stored and whether it ever leaves the operator's
			environment. The next playground addresses that directly.
		</LqText>

		<!-- 7: Data Residency -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-data-residency">
			<h2 id={s['data-residency'].id} class="lq-section-h">{s['data-residency'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				LQ.AI is self-hosted. By default, all conversation data, knowledge base content, and skill
				definitions stay within the operator's deployment — they never touch LegalQuants
				infrastructure. The only outbound path is the inference call from the Gateway to the chosen
				provider, and only when the matter's tier floor permits it. This map shows every data store,
				every outbound boundary, and which tiers cross each boundary. The Anonymization Layer
				middleware (M2-shipped — see playground 6 above) is one of the controls that crosses this
				surface; this map shows where its pre/post substitution sits relative to every storage and
				egress point in the system.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/data-residency.html"
					title="Data Residency — Where data lives"
					loading="lazy"
					data-testid="learn-playground-data-residency"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/data-residency.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/architecture.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/architecture.md</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/router.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">gateway/app/router.py</a
					>
				</span>
			</div>
		</section>
		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The seven playgrounds above trace the engine and its boundaries. The final three demonstrate
			the M3 capability surfaces — Playbooks, Tabular Review, and the Word add-in — built on that
			engine.
		</LqText>

		<!-- 8: Playbook execution cascade -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-playbook-cascade">
			<h2 id={s['playbook-cascade'].id} class="lq-section-h">{s['playbook-cascade'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				A Playbook codifies an organization's standard positions on common contract issues. Applying
				one runs a four-node LangGraph cascade — retrieve → classify → redline → compile — that
				walks each position, extracts the matching clause, classifies it against the standard, and
				drafts a redline where it deviates. This playground steps through that cascade
				position-by-position against synthetic NDAs. The per-position references are the verbatim
				matched clause text (lexical FTS), not the M2 Citation Engine verification cascade — that
				integration is deferred.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/playbook-cascade.html"
					title="Playbook executor — 4-node cascade"
					loading="lazy"
					data-testid="learn-playground-playbook-cascade"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/playbook-cascade.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/playbooks/nodes.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/playbooks/nodes.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/playbooks.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/playbooks.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			A Playbook reviews one contract against many positions. Tabular Review inverts that — many
			contracts against a few questions, in a grid.
		</LqText>

		<!-- 9: Tabular Review grid -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-tabular-review">
			<h2 id={s['tabular-review'].id} class="lq-section-h">{s['tabular-review'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				Tabular Review extracts the same set of questions across a set of documents and lays the
				answers out in a grid — one row per document, one column per question. Each cell is grounded
				in the chunks the model cited; in the app, select a cell to see its citations in the right
				sidebar. This playground renders a small grid of synthetic NDAs; its citation drawer shows
				some of what the app's cell details show, but not the row or the column's question. Per-cell citations are display-only chunk references today (a synthetic
				citation id), not Citation-Engine-resolved provenance.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/tabular-review.html"
					title="Tabular Review — grid + cell citation drawer"
					loading="lazy"
					data-testid="learn-playground-tabular-review"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/tabular-review.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/tabular/nodes.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/tabular/nodes.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/tabular-review.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/tabular-review.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Playbooks and Tabular Review run in the web app. The Word add-in brings the deployment into
			the operator's editor — the last playground walks its install and auth flow.
		</LqText>

		<!-- 10: Word add-in install + auth flow -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-word-addin-flow">
			<h2 id={s['word-addin-flow'].id} class="lq-section-h">{s['word-addin-flow'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				The Word add-in is an Office.js task pane installed against the operator's own deployment.
				This playground walks the four-stage flow: admin generates a per-deployment manifest, the
				operator sideloads the unsigned manifest via the Microsoft 365 Admin Center (which warns
				about the unsigned add-in — expected while the package is unsigned), the task pane completes OAuth against the
				deployment, and the version handshake confirms compatibility. M3 shipped the plumbing only —
				the in-pane feature surface (chat, skills, playbooks) is deferred (DE-287; M4 closed without
				it — community-friendly), and the signed distribution package is community-led.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/word-addin-flow.html"
					title="Word Add-In — install + auth flow"
					loading="lazy"
					data-testid="learn-playground-word-addin-flow"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/word-addin-flow.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/word_addin.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/api/word_addin.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/word-addin.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/word-addin.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Every chat-send, playbook run, and tabular extraction emits a distributed trace. The final
			playground makes the full span hierarchy visible — from the HTTP boundary at the api down
			through inference dispatch, anonymization, and citation verification — so operators can answer
			latency, cost, and data-handling questions from a single trace view.
		</LqText>

		<!-- 11: OTel trace visualizer -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-otel-eval">
			<h2 id={s['otel-eval'].id} class="lq-section-h">{s['otel-eval'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				Every chat-send is one OpenTelemetry trace spanning api → gateway → provider, with domain
				spans for citation verification, anonymization, skill dispatch, and inference carrying
				counts and types only — never raw entity values, prompt text, or response content. This
				playground lets you toggle the citation path, anonymization state, workflow type, and
				provider tier to see how the span tree changes, and shows which span attribute answers each
				of the five questions an operator is most likely to ask in production.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/otel-eval.html"
					title="OTel trace — chat-send end to end"
					loading="lazy"
					data-testid="learn-playground-otel-eval"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/otel-eval.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/observability.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/observability.md</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/observability_helpers.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/observability_helpers.py</a
					>
				</span>
			</div>
		</section>
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-autonomous-flow">
			<h2 id={s['autonomous-flow'].id} class="lq-section-h">{s['autonomous-flow'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				The Autonomous Layer (M4, shipped) runs a single agent on your behalf — on a schedule, or
				when documents arrive — without you watching each step. Because no human approves each
				action, the agent runs through declared phases behind one brake-checked chokepoint, and
				every run produces an auditable receipt. Step through a session below and trip each brake
				yourself.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/autonomous-flow.html"
					title="Autonomous flow — a single agent, fully audited"
					loading="lazy"
					data-testid="learn-playground-autonomous-flow"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/autonomous-flow.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/LQVern/agentic-flow-alignment-guide.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">agentic-flow-alignment-guide.md</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0013-autonomous-layer-design-influences.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0013</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The flow above showed a single session start to finish. But what schedules those sessions,
			what feeds them documents, and what captures what they learn? The next playground breaks the
			Autonomous Layer into its four primitives.
		</LqText>

		<!-- 13: autonomous-primitives -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-autonomous-primitives">
			<h2 id={s['autonomous-primitives'].id} class="lq-section-h">{s['autonomous-primitives'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				An autonomous session does not run in isolation — it is wired to four primitives that decide
				when it runs and what it carries across runs. <strong>Watches</strong> trigger a session
				when matching documents arrive; <strong>schedules</strong> trigger it on a cron-like
				cadence; <strong>memory</strong> persists what a session learned so later runs build on it;
				and the <strong>precedent lifecycle</strong> promotes vetted work product into reusable precedent.
				This playground steps through each primitive and shows how it feeds the session you saw in playground
				12. The Autonomous Layer shipped in M4.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/autonomous-primitives.html"
					title="Autonomous primitives — watches, schedules, memory, precedent"
					loading="lazy"
					data-testid="learn-playground-autonomous-primitives"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/autonomous-primitives.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/autonomous.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/api/autonomous.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/autonomous-layer.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/autonomous-layer.md</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Every one of these surfaces — chat, playbooks, autonomous sessions — leans on the same
			retrieval foundation: finding the right knowledge-base chunks for a given query. The next
			playground opens up how that retrieval actually works.
		</LqText>

		<!-- 14: kb-hybrid-retrieval -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-kb-hybrid-retrieval">
			<h2 id={s['kb-hybrid-retrieval'].id} class="lq-section-h">{s['kb-hybrid-retrieval'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				When a message needs grounding context, LQ.AI does not rely on vector search alone. It runs <strong
					>hybrid retrieval</strong
				>: a lexical full-text-search pass (Postgres FTS) and a vector cosine-similarity pass run in
				parallel, and their results are fused into a single ranked set so that both exact-term
				matches and semantically-related passages surface. This playground lets you issue a query
				against synthetic KB chunks and watch the lexical scores, the vector scores, and the fused
				ranking that the engine ultimately uses. Knowledge-base retrieval shipped in M1.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/kb-hybrid-retrieval.html"
					title="Knowledge-base hybrid retrieval — lexical + vector, fused"
					loading="lazy"
					data-testid="learn-playground-kb-hybrid-retrieval"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/kb-hybrid-retrieval.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/knowledge/retrieval.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/knowledge/retrieval.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/knowledge_bases.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/api/knowledge_bases.py</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Retrieval finds the right chunks, but the chunks are only part of the context. A matter's
			organization profile, its attachments, and its privilege and tier settings all shape what a
			request is allowed to do. The next playground shows that context being assembled.
		</LqText>

		<!-- 15: projects-org-tiers -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-projects-org-tiers">
			<h2 id={s['projects-org-tiers'].id} class="lq-section-h">{s['projects-org-tiers'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				Every request runs inside a matter (a project), and the matter carries the context that
				shapes it: the organization profile (the house voice and standard positions), the matter's
				attachments and knowledge bases, and its privilege flag and tier floor. This playground lets
				you configure a matter and watch how each of those settings flows into the assembled request
				— including how a privileged matter or a stricter tier floor narrows which providers the
				Gateway will permit. Projects, organization profiles, and tier floors shipped in M1.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/projects-org-tiers.html"
					title="Projects, org profile, and tier floors — shaping a request"
					loading="lazy"
					data-testid="learn-playground-projects-org-tiers"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/projects-org-tiers.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/projects.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/api/projects.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/gateway/app/tier_floor.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">gateway/app/tier_floor.py</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Everything so far has been about work already inside LQ.AI. The last playground covers getting
			work in — the Slack and Teams intake bridges — and is honest about how much of it is verified
			today.
		</LqText>

		<!-- 16: intake-bridges -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-intake-bridges">
			<h2 id={s['intake-bridges'].id} class="lq-section-h">{s['intake-bridges'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				The intake bridges let an operator connect a Slack workspace or a Microsoft Teams tenant so
				that requests can flow into LQ.AI from where the business already works. This playground
				walks the OAuth install flow and the admin lifecycle (list, soft-delete) for a connected
				bridge.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest partial state:</strong> the backend plumbing and admin lifecycle shipped in
				M3, but the live OAuth install handshake is unverified against real Slack and Teams tenants
				(<strong>DE-312</strong>), and the inbound <code>/lq</code> command path is inert — it does
				not yet dispatch a request (<strong>DE-288</strong>). Treat this surface as scaffolding, not
				a production-ready intake channel.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/intake-bridges.html"
					title="Slack/Teams intake bridges — OAuth install + admin lifecycle"
					loading="lazy"
					data-testid="learn-playground-intake-bridges"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/intake-bridges.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/intake-bridges.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">docs/intake-bridges.md</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/api/admin_intake_bridges.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/api/admin_intake_bridges.py</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The newest capability lets the assistant look up case law and reach operator-approved
			connectors — without ever loosening the security boundary. This last playground walks that
			governed path and lets you switch each guardrail off to see how the boundary reacts.
		</LqText>

		<!-- 17: governed-tool-flow -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-governed-tool-flow">
			<h2 id={s['governed-tool-flow'].id} class="lq-section-h">{s['governed-tool-flow'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				When the assistant looks up case law (CourtListener) or calls an operator-approved connector
				(an MCP server), the request leaves your environment only through the Inference Gateway —
				the single audited egress. The operator chooses which connectors exist; every call is
				tier-gated and audited (counts and types only, never the raw arguments or results); per-user
				connector tokens travel in a header and are never logged; and a destructive tool pauses for
				your explicit approval. Step through the flow, then flip any guardrail off to see the
				boundary refuse, prompt, or pause. <strong>Available today:</strong> the governed backend tool-loop,
				egress boundary, per-user OAuth, audit, the confirmation-gate protocol, the in-chat confirmation
				and connect prompts that render this gate inside the chat, rich case-law provenance — source-kinded
				citations with provenance pills for the external sources a tool call pulled in — and the procedural
				case-law research skill.
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/governed-tool-flow.html"
					title="Governed Tool Boundary"
					loading="lazy"
					data-testid="learn-playground-governed-tool-flow"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/governed-tool-flow.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0014-gateway-egress-boundary-for-tool-providers.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0014</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0015-governed-tool-calling-model.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0015</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/chat/tool_loop.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/chat/tool_loop.py</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The governed tool boundary above answers "what can the assistant reach, and how is that reach
			controlled." The five playgrounds below answer what happens to what it reaches: where that
			authority content is registered, where the record of what was read lives, how a turn's
			citations are verified against that record before they render, what is derived from the record
			after the fact (is this still good law?), and the governed agentic session that orchestrates
			all four across the life of a matter — plan, act, observe, replan, one brake-checked
			chokepoint at a time. This is the fiduciary-grade cluster.
		</LqText>

		<!-- 18: authority-sources -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-authority-sources">
			<h2 id={s['authority-sources'].id} class="lq-section-h">{s['authority-sources'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				Every authority citation traces back to a registered content source — CourtListener, SEC
				EDGAR, EUR-Lex, and the others in the 4-entry registry. Each source declares its name, type,
				jurisdiction, coverage, content kinds, and the operations it supports; the registry is what
				the governed tool boundary (section 17) consults to decide what an authority lookup can
				reach. This playground lets you inspect each source, toggle whether it is
				operator-configured, and see how the registry reports availability.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest state:</strong> EUR-Lex is get-by-CELEX only — no keyword search (<strong
					>DE-374</strong
				>) or treaty lookup (<strong>DE-375</strong>) yet. Sources are operator-config-gated; a
				registered source with no configured provider is reported unavailable-with-reason, never
				silently omitted. The registry exposes name / type / jurisdiction / coverage / content_kinds
				/ ops only — never auth keys, cost, or secrets (ADR 0021).
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/authority-sources.html"
					title="Authority Source Registry"
					loading="lazy"
					data-testid="learn-playground-authority-sources"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/authority-sources.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/research/registry.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/research/registry.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0021-content-source-registry-and-free-source-expansion.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0021</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The registry says what a lookup is allowed to reach. The next playground shows what gets
			recorded once it does.
		</LqText>

		<!-- 19: citation-ledger -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-citation-ledger">
			<h2 id={s['citation-ledger'].id} class="lq-section-h">{s['citation-ledger'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				Every claim a turn makes against a source — quoted or provenance-only — writes a ledger
				entry: the claim text, the source id, and (for quote-bearing claims) a character offset into
				that source. This playground shows a turn's ledger entries; click a quote-bearing claim to
				trace it to its source id and offset, and see how a provenance-only entry (a source a tool
				call surfaced but that no claim quotes) differs.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest state:</strong> the ledger references content by id + character offset only — no
				raw payloads live in the audit layer (P3). A trace resolves an id + offset; the quoted text itself
				is not stored in the ledger row (ADR 0018).
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/citation-ledger.html"
					title="Citation Ledger"
					loading="lazy"
					data-testid="learn-playground-citation-ledger"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/citation-ledger.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/citation/ledger.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/citation/ledger.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0018-citation-ledger-and-fiduciary-grade-output.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0018</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			A ledger entry is a record, not a verdict. The next playground shows how a turn's ledger
			entries are recomputed into a pass/fail decision before the response is allowed to render.
		</LqText>

		<!-- 20: fiduciary-gate -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-fiduciary-gate">
			<h2 id={s['fiduciary-gate'].id} class="lq-section-h">{s['fiduciary-gate'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				The gate assembles a turn's citation set from its ledger entries and recomputes a PASS /
				SUPPORTED / FAIL verdict live and deterministically — it never trusts a previously-stored
				verdict. This playground lets you assemble a citation set from quote-bearing and
				provenance-only claims and watch the verdict recompute as you add or remove entries.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest state:</strong> chat vs autonomous verdict-tier parity gaps remain (<strong
					>DE-370</strong
				>
				/ <strong>DE-371</strong>) — the gate runs on both the chat and autonomous paths, but tier
				handling is not yet identical across them (ADR 0018 D3).
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/fiduciary-gate.html"
					title="Fiduciary Gate"
					loading="lazy"
					data-testid="learn-playground-fiduciary-gate"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/fiduciary-gate.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/citation/gate.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/citation/gate.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0018-citation-ledger-and-fiduciary-grade-output.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0018</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			The gate verifies a citation at the moment it renders. A separate question is whether the case
			behind that citation is still good law months or years later — the next playground covers what
			gets derived after the fact.
		</LqText>

		<!-- 21: treatment-layer -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-treatment-layer">
			<h2 id={s['treatment-layer'].id} class="lq-section-h">{s['treatment-layer'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				For a cited case, the treatment layer computes a rollup — how citing cases have treated it —
				from the citation graph plus a bounded judge pass over citing-case signals. This playground
				lets you pick a cited case and inspect the derived treatment rollup alongside the
				citing-case signals that produced it.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest state:</strong> derived, not editorial — computed from the citation graph
				plus a judge pass, not an authoritative citator. Judge input snippets are transient and
				never stored (P3); the stored row is a rollup (<code
					>derived_method='citation_graph+judge'</code
				>) with a 30-day TTL and a bounded judge budget (ADR 0019).
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/treatment-layer.html"
					title="Treatment Layer"
					loading="lazy"
					data-testid="learn-playground-treatment-layer"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/treatment-layer.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/citation/treatment.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/citation/treatment.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0019-transparent-validity-treatment-layer.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0019</a
					>
				</span>
			</div>
		</section>

		<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-transition">
			Registry, ledger, gate, and treatment layer are four separate mechanisms. The last playground
			puts them together inside a single governed session that plans, acts, observes, and replans
			over the life of a matter.
		</LqText>

		<!-- 22: matter-session-flow -->
		<section class="lq-how-section" data-testid="lq-ai-learn-how-section-matter-session-flow">
			<h2 id={s['matter-session-flow'].id} class="lq-section-h">{s['matter-session-flow'].title}</h2>
			<LqText as="p" size="14" tone="primary" leading="relaxed">
				A matter session runs a plan → act → observe → replan loop over a matter's research — the
				same brakes that gate autonomous flow (section 12), plus a per-phase step cap. Each act step
				is a governed tool call: the model chooses which registered source to query and when, the
				ledger records what it read, and the gate verifies each citation before it reaches you. This
				playground steps through a session and lets you trip each brake yourself.
			</LqText>
			<LqText as="p" size="13" tone="secondary" leading="relaxed">
				<strong>Honest state:</strong> the backend is shipped; there is no dedicated matter-intake UI
				yet — this capability reuses the autonomous session UI. An out-of-allowlist planner proposal is
				rejected, not executed; the model chooses which governed tool and when — it never invents one
				(ADR 0020 / ADR 0015).
			</LqText>
			<div class="lq-playground-wrap">
				<iframe
					src="/learn/playgrounds/matter-session-flow.html"
					title="Matter Session Flow"
					loading="lazy"
					data-testid="learn-playground-matter-session-flow"
					style="width: 100%; height: 900px; border: 1px solid var(--lq-border); border-radius: var(--lq-radius-card);"
				></iframe>
			</div>
			<div class="lq-playground-foot">
				<a
					href="/learn/playgrounds/matter-session-flow.html"
					class="lq-link lq-fullscreen-link"
					target="_blank"
					rel="noopener noreferrer">Open full-screen <IconExternalLink size={14} stroke={1.75} class="lq-inline-icon" aria-hidden="true" /></a
				>
				<span class="lq-source-ref">
					Source:
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/autonomous/planner.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/autonomous/planner.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/api/app/autonomous/guard.py"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">api/app/autonomous/guard.py</a
					>;
					<a
						href="https://github.com/LegalQuants/lq-ai/blob/main/docs/adr/0020-governed-agentic-legal-matter-sessions.md"
						class="lq-link"
						target="_blank"
						rel="noopener noreferrer">ADR 0020</a
					>
				</span>
			</div>
		</section>
	</div>

	<footer class="lq-how-footer">
		<LqText as="p" size="14" tone="secondary" leading="relaxed">
			<a href="/lq-ai/learn/build" class="lq-link">Ready to contribute?</a>
			— The build page explains how to contribute a skill, a mini-PRD, or a bug fix.
		</LqText>
		<LqText as="p" size="14" tone="secondary" leading="relaxed">
			Want the architect's view? Read
			<a
				href="https://github.com/LegalQuants/lq-ai/blob/main/docs/architecture.md"
				class="lq-link"
				target="_blank"
				rel="noopener noreferrer">docs/architecture.md</a
			>
			with its Mermaid diagram.
		</LqText>
	</footer>
	</LearnArticle>
</div>

<style>
	.lq-learn-how-page {
		padding: var(--lq-space-6);
	}

	.lq-learn-how-page :global(.lq-inline-icon) {
		vertical-align: -0.125em;
	}

	.lq-learn-head {
		margin-bottom: var(--lq-space-6);
	}

	.lq-learn-head :global(.lq-page-intro) {
		max-width: 68ch;
		line-height: 1.6;
	}

	.lq-how-sections {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-8);
	}

	.lq-how-section {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
	}

	.lq-section-h {
		font-size: 16px;
		font-weight: 600;
		color: var(--lq-text);
		margin: 0;
	}

	.lq-how-sections :global(.lq-transition) {
		font-style: italic;
		padding: var(--lq-space-4) 0;
		border-top: 1px dashed var(--lq-border);
		border-bottom: 1px dashed var(--lq-border);
		margin: 0;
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

	.lq-playground-wrap {
		border-radius: var(--lq-radius-card);
		overflow: hidden;
	}

	.lq-playground-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-3);
		flex-wrap: wrap;
	}

	.lq-fullscreen-link {
		font-size: 13px;
		font-weight: 500;
	}

	.lq-source-ref {
		font-size: 12px;
		color: var(--lq-text-tertiary);
	}

	.lq-how-footer {
		padding: var(--lq-space-6) 0;
		border-top: 1px solid var(--lq-border);
		margin-top: var(--lq-space-6);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
	}
</style>
