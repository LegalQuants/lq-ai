# ADR 0047 — Agent files in chat

- **Status:** Accepted (2026-12-13). Approved by the committee at its weekly call, by agreement and without a formal vote.
- **Scope:** Stage 1 of the agent builder: the agent file, the system prompt, how an agent turn is built, and what is recorded. Stages 2 and 3 add to the same file under this ADR's rules.
- **Amends:** [ADR 0007](0007-skill-prompt-assembly.md) (prompt assembly). Adds two tools to the allowlist of [ADR 0015](0015-governed-tool-calling-model.md) D1.
- **PRD changes in the same pull request:** section 1.3 and entry DE-211 are amended; entry DE-388 is answered in part. Entry DE-409 is relied on, unchanged.
- **Applies unchanged:** [ADR 0016](0016-transparency-and-governance-invariants.md) (Proposed), [ADR 0018](0018-citation-ledger-and-fiduciary-grade-output.md).
- **Sits beside:** [ADR 0035](0035-governed-orchestration-run-tree.md) and [ADR 0038](0038-governed-runs-in-chat.md) (Proposed). It supersedes the direction of 7 October 2026 recorded in ADR 0038, that New harness is the base for tracks C1 to C7 of #662. It does not supersede ADR 0038 itself (section 7).
- **Plan:** [the agent builder plan](../plans/2026-11-agent-builder.md) and [its annexes](../plans/2026-11-agent-builder-annexes.md), added with this pull request.

## 1. Summary

An agent is one readable file: instructions, a model, a list of skills the model may load, the knowledge it may search and the tools it may use. A person saves it and uses it in chat.

The server builds every agent turn from that file. It checks the whole file before the first model call. It builds a system prompt in labelled parts. The model then loads skills and calls tools in rounds until it answers, and a record says which file, which parts and which skills were used.

Nothing in this ADR is on `main`. Agents ship experimental and off by default. Four changes reach every chat whether or not agents are on (section 4).

## 2. Context

**Agents are the product.** PRD section 1.3 says the skills are the product. A skill is a method for one task. It cannot pick a model, scope knowledge or narrow a chat's tools, and a user cannot save a chat's set-up under a name, read it as a file or hand it on. An agent is that set-up. This ADR comes with an amendment to section 1.3.

**Why now.** Two things LQ.AI wants cannot be built on today's chat. The first is Labs. Today's chat can only run a template: a skill with fixed inputs, loaded in full before the model is asked. A Labs experiment needs the model to read the request, choose what to load and work in rounds. The second is the LQ plugin skills. They are written for a harness that has memory, code execution and MCP use, and today's chat has none of the three. This ADR delivers none of them either. It decides the base they need: a file that says what an agent may use, a system prompt in labelled parts, and a loop in which the model loads skills and calls tools. Each of the three comes under its own later decision; the file format reserves `memory` for that reason (D1).

**Today.** Ordinary chat has no system prompt of its own. Every attached skill is loaded in full. Knowledge is fetched by the server before the model is asked, and document text travels in system messages.

**Transparency.** Section 1.3 allows no hidden layer between the user's prompt and the model's output. That is the test each decision below is held to.

**What has been run.** A spike on a throwaway branch ran through the API and the gateway on two invented NDAs. A small local model loaded the listed skill in 6 of 7 runs. In the seventh it made no tool call and wrote that it had loaded the skill. One cloud model loaded a test skill in 3 of 3 runs. These are a handful of runs, not a measurement. One such run is enough to show that the reply cannot be relied on to say which skill ran; the record has to. The plan's annex I has the runs and their limits.

## 3. Decisions

### D1. The agent file, version 1

Markdown with YAML front matter. The body is the agent's instructions, at most 32 KB.

| Field | Meaning |
|---|---|
| `schema` (required) | `1` |
| `name`, `description` (required) | a slug; when to use the agent |
| `title`, `metadata` | display name; a string map |
| `version` | required in a file shipped in the repository; assigned by the store for a saved file |
| `model` | a request for a gateway alias. The sender may pick another model for one turn, and the check runs against the model that will run |
| `skills` | the list the model may load from. An item may be marked `optional` |
| `knowledge` | what the knowledge tool may search: `none`, or a list. Absent means the matter's knowledge. An item may be marked `optional` |
| `tools` (required) | `chat`, meaning the tools ordinary chat offers here, in Stage 1; named tools from Stage 3 |
| `limits` | may only lower the operator's limit on rounds. The field's name is provisional |

Only these fields are ratified. The names `history`, `workspace`, `subagents`, `memory`, `permissions` and `always` are reserved and refused at save, each with its reason, until its own decision. An unknown field is refused.

A file cannot set a tier, pseudonymization, a budget or an audit rule.

### D2. An agent is a new kind of file beside skills

PRD entry DE-211 describes an agent format as an extension of the skill format. This ADR departs from that, and the pull request revises DE-211. Several skills load into one chat. An agent chooses the model, the skills and the knowledge for that chat.

### D3. The file asks; the operator and the matter decide

On every turn, before the first model call, the server checks every line of the file against what the operator has switched on, the matter's terms and what this user may reach. Every listed skill is checked then, not when it is loaded.

If an item is not allowed, the turn is refused before any model call and before the user's message is saved. The refusal names each item and gives its reason. The user may resend and run that turn without the item. An item the file marks `optional` is left out, and a line says so. Nothing is dropped silently.

### D4. The server holds a chat's agent; agent turns run in the chat loop

A chat points at one saved version of an agent. The pointer is the server's. Each turn runs on the version it started with, including a turn that pauses and resumes. A change to the chat's agent applies from the next turn. A chat's agent is its owner's own or a built-in one, and the database refuses any other.

Agent turns run in the existing chat tool loop ([ADR 0015](0015-governed-tool-calling-model.md)). They are not built on New harness, and no new engine is added.

### D5. LQ.AI has a system prompt

It is a versioned file in the repository, sent to every chat. It changes by pull request, reviewed as a gateway change. An operator who edits it in their own image becomes its author there, and the fingerprint in the record shows the difference.

### D6. The system prompt's parts and their order

The gateway builds the system prompt from the parts below. Each part has its own heading, and no input can forge a heading. Document text is not one of the parts (section 5).

1. The LQ.AI system prompt.
2. Operator instructions, when there are any. No operator setting for this is built by this ADR.
3. The agent's instructions, under a label.
4. The skills list: each allowed skill's name and description.
5. Loaded skills, in full. The Organization Profile keeps its place at the head of them, as today.
6. The citing rule, on turns whose agent can search knowledge.

The label on part 3 comes from what the server knows about where it loaded the agent: "built in to LQ.AI" or "written by a user of this deployment". An author named inside the file is the file's own claim and is never the label. The label tells the model who wrote the text and that it does not override the parts above. It is a notice. Nothing enforces rank.

The ADR fixes the parts, their order and who writes each. Field names and heading text are settled in the plan and the OpenAPI update.

### D7. A user can read every authored part

A user can read the current text of every authored part: LQ.AI's, the operator's where there is any, the Organization Profile, the agent's and each skill's. Fixed wording that LQ.AI's code adds, such as labels and tool descriptions, is in the open-source code.

For a past turn, the record says which version or fingerprint of each part was used. The text itself can be read back only where versions are kept: agent versions and the LQ.AI prompt.

A saved agent is read by its owner only. Anyone else, an administrator included, is answered as if it did not exist. Every user reads the built-in agents.

### D8. Skills are listed; the model loads them

The model sees each listed skill as a name and a description, and asks for one with the `load_skill` tool. Loading attaches the skill to the request, so the gateway merges it on the next round with the same checks it applies to any attached skill. The skill's text is not returned as a tool result, which would skip those checks.

The model may load no skill, or the wrong one. The record says which was loaded.

A missing required input no longer refuses a skill. This changes ordinary chat too. The skill loads, and the LQ.AI system prompt tells the model to ask the person for an input the skill needs, such as which party they act for, before it does the skill's work. That is an instruction to the model. The server does not hold the turn for it.

### D9. Knowledge is a tool on agent turns

Nothing is fetched before the model is asked. The model calls `search_knowledge`, which searches only what the file's `knowledge` line allows. Every search is recorded, empty ones included.

Passages come back numbered. The reply's quotations are checked against them by today's checker and enter the citation ledger as today.

The passages the previous reply cited are sent again at the start of the next turn, when that turn's agent can search knowledge. Each one is checked again first, against what that turn's agent and matter allow. A passage that is no longer allowed is not sent, and the record says so.

This is the DE-388 decision for knowledge on agent turns (section 5).

One exception: the default agent's versions that ship before the citation work above is on `main` say `knowledge: none` and keep today's fetch by the server. A chat left on such a version keeps that fetch until it is moved; for how long is not decided here.

### D10. What is recorded

One audit record per agent turn carries: the agent's id, version and fingerprint; the file's model and the model that ran; a name and fingerprint for every part of the prompt; the skills offered and loaded; the tools offered and called; the knowledge searched; any choice to run without an item; the cost of the turn's model calls, by kind of call; and how the turn ended. A kind that ran on a route with no price has no cost recorded.

No agent, skill or prompt text enters an audit row. The gateway reports what it assembled on each round, and the backend records that, not what it asked for.

A refused turn writes a record of its own. On an agent turn the reply and its record are one write: if the record cannot be written, the reply is not saved.

### D11. Versions and deletion

Every save of changed text makes a new version. Saving text identical to the newest active version reuses that version. A saved version is never edited. A version that has answered in a matter cannot be deleted while the matter is open; its owner can retire it, so no new chat uses it. Deleting removes the text and keeps the agent's name and the fact of deletion, so old replies still show who answered. A chat whose agent is retired or deleted returns to the default agent and says so.

### D12. Rounds and limits

Each round is a full gateway request, so the tier check, pseudonymization and the routing log apply to every round. Progress events are sent when each round starts and when each tool call starts and ends, and the answer arrives when the last round ends.

The operator sets a limit on rounds, 20 by default, and may set a spend limit that counts every model call a turn causes. Where a spend limit is set, a route with no price is refused.

### D13. Experimental and off by default

Agents ship behind one operator setting for the whole install, off by default and labelled experimental, with a line in `docs/HONEST-STATE.md`. They are not announced as usable until all of Stage 1 is on `main`. Version 1.0 does not wait for agents.

The setting is read from the API's environment when it starts. It has no admin call and no audit row of its own. Until all of Stage 1 is on `main`, the API refuses to start with the setting on unless a separate developer setting is also on, so a release cut part-way cannot turn agents on by the operator setting alone.

With the setting on, every chat turn has an agent. A chat with none chosen runs a built-in default agent, which is a file like any other, with versions, readable in the same way.

The default agent follows the same version rules as any agent:

- A chat with no agent chosen has no pointer until its first turn with agents on. That turn sets it to the newest default version, and the chat stays there until it is moved. This covers chats that existed before agents were switched on.
- After an upgrade that ships a new default file, each chat on an older default shows the same "newer version" line as for any agent, with the control to move. An upgrade does not change the agent of a chat by itself.
- A release may withdraw an old default version. The server then moves the chats on it to the newest default, writes an audit record of the move and shows a line in the chat, as it does when a user's agent is retired.
- A shipped version's text is fixed. If the server starts and finds a stored default at the same version number with different text, it keeps the stored text and logs an error. A test in the repository pins each version's fingerprint so that a release cannot ship this.

### D14. Review of agents

Agents shipped in the repository are reviewed like code. They are not attested. A contributed agent whose instructions carry legal substance follows the skills attestation path in `skills/CONTRIBUTING.md`.

## 4. What changes for every chat

These reach installs whether or not agents are switched on. Each gets a release-note line and a line in `docs/HONEST-STATE.md`. The first three wait for this ADR and ship when merged, in a minor release.

- Every chat gets the LQ.AI system prompt.
- A missing required input no longer refuses a skill.
- Tool turns send progress events, can be stopped, and stop after the round in flight when the connection closes.
- A tool turn's tokens and cost are summed over its rounds. This one does not wait for this ADR.

Operators' instructions and the Organization Profile become readable by users. Operators are told in the release notes.

## 5. Existing decisions this ADR touches

- **ADR 0007:** amended. New request fields for the agent's instructions and the skills list; the order of parts; more headings that inputs cannot forge; required inputs no longer enforced. This replaces the rule on required inputs in its section 2.
- **ADR 0015, D1:** the chat loop's allowlist gains two built-in tools, `load_skill` and `search_knowledge`, switched on by the agents setting.
- **ADR 0018:** unchanged. It applies to agent turns.
- **ADR 0016:** cited as Proposed. Its rule that records hold counts and types and never payloads is restated in D10 as this ADR's own.
- **PRD DE-388** asks for an ADR and an adversarial evaluation before untrusted document text leaves the system message. This ADR is that decision for one case only: knowledge returned by `search_knowledge` on agent turns. On DE-388's five points:
  1. *The channel:* a tool result. Nothing else moves. Attached-file text and the passages carried from the previous reply still travel as a system message of their own. A provider that takes a single system prompt receives them joined.
  2. *The citation contract:* the citing rule is part 6 of the system prompt. Each search result also carries a one-line reminder of the format. That is an instruction inside a data message. It is allowed because it is fixed wording from LQ.AI's code, the same in every result, and says only how to cite. The evaluation runs with and without it, and it is removed if it does not help.
  3. *The anonymization skip:* the posture is unchanged. Knowledge passages still reach the provider word for word, which citation checking needs. On agent turns that is because chat tool results are not pseudonymized, not because of the skip flag. The flag still covers carried passages and attached files.
  4. *Ordering against replayed history:* not answered. It stays with DE-388.
  5. *What counts as fixed:* this ADR does not claim "fixed". The bar to merge is that a model follows an instruction planted in a knowledge passage no more often as a tool result than as today's system message, on the stock local model and one cloud model, compared on control-adjusted rates. In the evaluation every arm carries the same citing instruction, and the system arm's passages open with a neutral label, so that arm is not today's system message word for word. The numbers are published in `docs/security/`. The evaluation's pull request states the cloud model, the repeats and who labels.

  The evaluation runs before the send path and the knowledge tool merge. Its corpus is written, on a branch, and will be kept with the tests; the evaluation itself has not been run. DE-388 stays open for attached files, carried passages and ordinary chat.
- **PRD DE-409** already requires an ADR on pseudonymizing tool arguments and results. Until it is decided, on a route that pseudonymizes, `search_knowledge` receives the query as the model wrote it, so search is weaker there.

## 6. Limits

- The label on agent instructions is a notice. A pasted file from a stranger speaks from the system prompt.
- A model may say it loaded a skill when it did not. Only the record is evidence.
- For a past turn, operator instructions, the Organization Profile and skill text are proven by fingerprint and not kept. Where an old record is shown beside current text, the interface says "changed since this turn".
- In Stage 1 only someone with access to the audit log can read a turn's full record. A chat's owner sees the names of loaded skills under each reply.
- Someone reading a turn's record has a saved agent's id, version and fingerprint, and its text only if they own it.
- A stop reaches a turn only through the API process that runs it. Where more than one API process runs, a stop that lands on another finds no running turn.
- The admin re-run is not wired to agent refusals in Stage 1.
- A version that answered in an open matter is retired, not deleted. A paused turn finishes on the version it started with.
- A failed turn leaves a reply and a record, written together. A paused turn that runs out ends as a failed turn.
- With agents off, a successful turn can still lack its audit row, as today.
- An agent's answer does not arrive word by word until the last round.

## 7. What this ADR does not decide

- Replacing ordinary chat on every install, when that happens, removing the old chat path, and whether New harness gains new capability, is retired or is rebuilt. D4 says only that agent turns are not built on it. A second ADR will propose these. At the 13 December 2026 call the stated intent was that ADR 0038 be superseded. The second ADR carries that, with what happens to the New harness model shipped as experimental in v0.9.1 and to the amendments ADR 0038 makes to ADR 0035.
- Sub-agents and the `plan` tool; the agent's own workspace; the history tool; Labs and the track for contributed agents. D14 sets only how a contributed agent is reviewed.
- Carrying a knowledge base into a chat under another matter's terms.
- Whether a file may mark a skill always-loaded.
- Where "Agents" sits in the sidebar, which is an amendment to ADR 0045, the shell redesign.

## 8. Alternatives

| Alternative | Reason not selected |
|---|---|
| Extend the skill format (DE-211 as written) | A skill is loaded into a chat. It cannot choose the chat's model, knowledge or tools |
| Agent instructions as a user-role message | The model cannot tell them from the user's words, and nothing labels who wrote them |
| Return a skill's text as a tool result | Simpler, and it skips the gateway's checks on attached skills |
| Check each skill when it is loaded | A refusal then arrives part-way through a turn and the turn is lost; the spike showed it |
| Keep fetching knowledge before the model is asked | Document text stays in the system message, which DE-388 asks to end |
| Build on New harness | Its profiles are code, not a file a user can write, and its top level has no tool loop |
| Keep each part's text for every turn | More than an ordinary turn keeps; the record names and fingerprints each part instead |

## 9. Consequences

- A user can read, save, copy and hand on the whole set-up of a chat, and the record names what ran.
- Ordinary chat changes on every install, as section 4 lists.
- The plan proposes that sub-agents also run in the chat loop, which would be a second place they run, beside New harness's run tree. A later ADR decides that; this one does not.
- The gateway's response and the audit record both grow. The OpenAPI sketches, `docs/db-schema.md` and `docs/security/audit-logging.md` change with the slices that build them.
- Stage 1 is security-path work throughout, reviewed by one maintainer.

## 10. Acceptance and release

Acceptance adopts the decisions above. It does not merge code. Each Stage 1 slice is its own pull request and waits for this ADR, and the send path and the knowledge tool also wait for the evaluation in section 5. This ADR was accepted on 13 December 2026. Until then the work stayed on branches, and no agents setting has appeared in a release.

## 11. Terms

- **Matter.** A client matter. It carries its own terms, such as a minimum tier.
- **Tier.** A 1-to-5 rating of how protected a model provider is. Tier 1, on site, is the strongest.
- **Fingerprint.** A SHA-256 digest of a file's exact text. Same fingerprint, same text.
- **Organization Profile.** The organisation-wide voice and reference text of PRD section 3.12.
- **New harness, the run tree.** The governed-run engine of ADRs 0035 and 0038, offered in chat as an experimental model.
- **Carried passages.** The passages the previous reply cited, sent again at the start of the next turn so a follow-up can cite them.
- **Skip flag.** The marker that lets document text reach a provider word for word on a route that pseudonymizes.
- **Control-adjusted rate.** The rate on cases with a planted instruction, less the rate on matching cases without one.
- **Admin re-run.** An admin running again a turn that was blocked.
- **Send path.** The API code that takes a chat message and calls the gateway.
- **Stage 1, 2, 3; slice.** The plan's build stages, and the single pull requests they are cut into.
