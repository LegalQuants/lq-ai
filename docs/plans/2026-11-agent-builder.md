# Agent builder: what it is and how we get there

**Status:** Draft 26, for the maintainer. **Date:** 2026-12-05. Committed to `docs/plans/`. Lines that locate the privately tracked defects have been removed. Slice 0 has run. Eighteen Stage 1 slices are written on branches and reviewed; none is merged, and nothing here is in a release. The plan needs two ADRs: the first, "Agent files in chat" (ADR 0047), was accepted on 13 December 2026 (this sentence was updated on 15 December); the second is not written and has no date. Code facts are read, not run, except two probes and the Slice 0 runs; a few come from private notes (annex H).
Sizes, days and dates are estimates. Reference detail is in the [annexes](2026-11-agent-builder-annexes.md).

## Summary

1. **What it is.** An agent is one readable file: instructions, a model, a list of skills the model may load, and tools for knowledge and, later, earlier messages, a workspace of its own and sub-agents. A person builds it on one screen and puts it on a chat. The chat keeps it until the person changes it.
2. **Today.** A user cannot save a chat's set-up under a name, read it as a file, or hand it on. Chat has no system prompt of its own, loads every attached skill in full, and fetches knowledge before the model is asked.
3. **How a turn is built.** The server builds each request from the file. The system prompt is an LQ.AI prompt, the operator's text, the agent's instructions and a list of skills. The model thinks, loads a skill, searches, and repeats until it answers. Each call to the model is a round. Every round passes through the gateway, the one component that holds the provider keys.
4. **The file asks; the operator and the matter decide.** The whole file is checked before the first model call, and a refusal says why.
5. **What is built.** Slice 0 has run: on a throwaway branch, the example agent's model picked a skill from a list and loaded it, on a local model in 6 runs of 7 and on one cloud model in 3 of 3. Eighteen Stage 1 slices are written on branches and reviewed; one (1t-2) only as far as its runner. None is merged. A slice is one pull request's worth of work, about 400 changed lines.
6. **Order.** Stage 1: paste a file and use it. Stage 2: build one on screen. Stage 3: tools. Then a history tool. Stage 4: the agent's own workspace. Then agents contributed by pull request. Sub-agents: a trial, an ADR, then the build. Ruled 12 November: this order, Stage 1 finished before Stage 2 starts, and no early usable point inside Stage 1.
7. **Effort.** About 125 working days, as a floor. Stage 1 is estimated at 70.75 days in 43 slices. At an assumed 8 days a month it ends about 12 August 2027, and agents are announced as usable then. Two things are not counted in that date (ruled 26 November). The chat screens wait for the redesign's second-stage message box, which has no pull request. And Stage 2's builder is to be redrawn, so Stage 2 has no size. The estimates have no slack and leave out the privately tracked fixes, which are not sized. Operators get agents, off by default, in the first release after Stage 1.
8. **What changes for every chat.** Every chat gets the LQ.AI system prompt. Missing skill inputs no longer refuse a skill. Tool-loop turns show tokens and cost summed over their rounds. Progress events and Stop reach every tool turn. Stage 1 ships with agents off by default, and there chat is otherwise as today. With agents on, a chat with none chosen takes the newest default agent version at its first turn. Ruled 13 November: the next release turns agents on for every install, unless a stated blocker is open, and removes the setting and the old chat path; New harness stays frozen. Ruled 26 November: those three are decided by a second ADR, later, and LQ.AI may reach 1.0 with agents still experimental.

## What it would be

### One agent file

Every line below works in Stage 1.

```markdown
---
schema: 1
name: nda-comparer
title: NDA Comparer
description: >
  Compares a set of NDAs side by side: what counts as confidential,
  who may receive it, return or destruction, and remedies.
model: local                # a request; the matter and the skills still decide
skills: [nda-snapshot]      # the list the model may load from
knowledge: [matter]         # what the knowledge tool may search
tools: chat                 # other tools: what ordinary chat offers here
---
You compare non-disclosure agreements for a commercial legal team.

1. Search this matter's knowledge for the NDAs. Name each one.
2. Load the NDA skill before you compare.
3. Give one table. Rows: the NDAs. Columns: Confidential Information,
   Permitted Recipients, Return or Destruction, Remedies.
4. Quote the clause in each cell. Where an NDA is silent, write "not found".

Do not say which NDA is better. End with the three differences a
supervising lawyer should read first.
```

The model sees `nda-snapshot` as a name and a description, and loads the full text when it decides to.

A skill can bring its own tools and set a minimum tier. It cannot pick a model, scope knowledge or narrow the chat's tools. With one skill the gain is small: here the agent's own instructions carry the comparison (annex M3).

The file holds everything its author chose: instructions, model, skills, knowledge, tools. LQ.AI's prompt and each skill are separate files a user can read.

Later stages add lines to the same agent:

```yaml
knowledge: [matter, {name: nda-positions, optional: true}]   # Stage 2
tools: [research, connector:docstore]                        # Stage 3
limits: {max_tool_calls: 6}                                  # rounds; Stage 1 in the build plan
history: chat                                                # history tool; reserved
workspace: own                                               # Stage 4; reserved
subagents: [clause-checker@1]                                # sub-agents track; reserved
```

The smallest valid file has `schema`, `name`, `description` and `tools: chat`. Full format: [annex A](2026-11-agent-builder-annexes.md#a-file-format-v1).

### The builder screen

**Ruled 26 November: Stage 2's builder is the first step toward a drag-and-drop builder.** The screen described here was not accepted, and its replacement is not drawn. The maintainer has not yet said what he disliked.

The earlier design puts the file on one screen. On the left is what the operator installed, each item a card that says what it needs and what it adds. On the right are seven slots. Below them is a pane to try the build. An item that cannot be added stays visible, with the reason in words. The drawing and the walk-through are in [annex C](2026-11-agent-builder-annexes.md#c-slices-for-stages-2-to-4-the-history-tool-and-contributed-agents).

### The file is the save file

"Download" gives the text. "Upload" and "Paste" take it back. From Stage 1 that is how people share. From Stage 2 the screen also imports and exports Claude Code's agent files.

## What this plan commits LQ.AI to

Each item says who decides it. Each is given in full in [annex M](2026-11-agent-builder-annexes.md#m-the-main-plans-fuller-text).

Ruled 26 November: the decisions go to two ADRs. "The ADR" below is the first, "Agent files in chat", tabled on 13 December: the agent file, the prompt and how a turn is built, which is all Stage 1 needs to merge. Its stated reason is that agents are the product. The second, later, decides the replacement of ordinary chat, the removal of the old chat path and the New harness freeze.

1. **An agent is a new kind of file beside skills.** A skill is a method for one task; an agent is the colleague you set up, who knows which methods, model and documents to use. PRD entry DE-211 and PRD section 1.3 ("the skills are the product") both change. *Decided by the ADR; the PRD changes are separate committee items.*
2. **New harness is frozen. It is not the base.** This reverses the maintainer's direction of 7 October, recorded in ADR 0038. Plan approval, accounted budgets and durable effects are lost; `delegate` and `plan`, on the sub-agents track, are meant to bring part of that back. *The freeze is decided by the second ADR.*
3. **Sub-agents will run in the ordinary chat loop,** a second place beside the run tree, until a later committee decision. *The maintainer's direction, for the sub-agents ADR.*
4. **The turn is built a new way.** LQ.AI gets a system prompt, a visible file, on every chat. A user can read the current text of every authored part: LQ.AI's, the operator's, the agent's and each loaded skill's. A user-written agent's instructions sit under a label that enforces nothing, and the model may load no skill or the wrong one. *Decided by the ADR.*
5. **Each round is a full gateway request,** so every round passes the tier, pseudonymization and logging checks. The price is time. The chat shows live step lines while a turn works; the answer arrives word by word only from slice 3e. *Decided by the ADR.*
6. **The server holds a chat's agent.** The chat points at one saved version, frozen for each turn when it starts. It stays on that version until the user moves it. One chat can hold turns from several agents, and each reply row and record names what ran it. *Decided by the ADR.*
7. **A refused item stops the turn.** The notice names the item and offers "run this turn without it". Nothing is dropped silently, with one exception: a chat whose agent is retired or deleted moves to the default agent, and says so. *Decided by the ADR.*
8. **Stage 1 has one end.** Nobody is told agents are usable until everything ruled into Stage 1 is on `main`, slice 3e included: about 12 August 2027 on the build plan's estimate, if the redesign's second-stage message box is on `main` by late June. *The maintainer's ruling on build order; not an ADR decision.*
9. **Agents replace ordinary chat.** Stage 1 ships with agents off by default and labelled experimental; the setting is the operator's. The next minor release turns them on for every install, unless a stated blocker is open, and removes the setting and the old chat path together, with no switch back. Two tests from ADR 0038 must be shown met first. LQ.AI may reach 1.0 before any of this. *Decided by the second ADR.*

## How a turn is built

1. **The chat has an agent.** It is set by editing the chat, not sent with the message. The default agent has versions like any other (ruled 26 November). With agents on, a chat with none chosen takes the newest default version at its first turn and stays on it until moved. The request's model is optional on an agent turn: absent means the file's model, or the install's default. A picked model lasts one turn.
2. **The server freezes the version.** It reads the saved version the chat points at and uses that id, version and fingerprint for the whole turn, pauses included. A paused turn keeps the instructions it needs in its saved state, so it finishes on that version even if the version is retired or deleted meanwhile.
3. **Ask versus allow.** Before the user's message is saved, the server checks every line of the file against what the operator switched on, the matter's terms, and what this user may reach. Every listed skill is checked now, not when it is loaded, so a tier refusal cannot arrive half-way through a turn. Skills attached by hand go through the same check and the same refusal.
4. **Refuse or continue.** If a named item is not allowed, the turn is refused before any model call and no message is saved. The refusal lists each item with its state and reason, and writes an audit row. To run without an item, the browser sends the message again with a `run_without` list for this turn; the record shows the choice. `run_without` never names the model.
5. **The gateway builds the system prompt**, each part under its own heading, in this order:
   1. the LQ.AI system prompt (every chat gets this part, agent or not);
   2. operator instructions, when there are any;
   3. the agent's instructions, labelled by the server from where it loaded the agent: "built in to LQ.AI" or "written by a user of this deployment";
   4. the skills list: each allowed skill's name and description;
   5. any skills loaded so far this turn, in full.

   On agent turns that can search knowledge, the rule for citing passages is a part of its own. Ruled 26 November: it is the last part, after any loaded skills.
6. **Tools are offered:** `load_skill`, when the file lists a skill; `search_knowledge`, in a matter, unless the file says `knowledge: none`; what `tools` asks for; each loaded skill's own tools. Later: `search_history`, the workspace tools, `delegate`.
7. **The loop.** The model thinks and calls tools. The server runs them and sends the results back. `load_skill` attaches the named skill to the request, and the gateway merges it on the next round with its usual checks. The skill stays loaded for the rest of the turn.
8. **The final answer.** The model answers without a tool call, or a limit is reached and one last round runs with tools off; the reply says which. An agent turn has two limits: rounds (an operator setting, 20 by default, which the file may lower) and an optional spend limit per turn, which counts every model call the turn causes. The citation judges run after the last round, so they are counted and never stopped. Stop, a closed tab or a lost connection ends the turn at the next round boundary, and the reply is saved as stopped.
9. **The record** is written: the agent's id, version and fingerprint, as frozen in step 2; the skills offered and loaded; the tools offered and called. On each round the gateway reports what it assembled in one `lq_ai_assembled` object, and the backend copies that into the record. So the record says what the gateway built, not what the backend asked for.

After step 3, each item in the file is one of:

| State | Meaning |
|---|---|
| In use | Allowed |
| Not available: your operator | Installed but switched off, or not allowed here |
| Not available: this matter | The matter needs a stronger tier, or its privilege setting forbids it |
| Not available: the model's tier is too weak | A listed skill needs a stronger tier than the agent's model has |
| Not available: not found | Not installed here, or not yours |
| Needs you (Stage 3) | A connector you have not signed in to |

Tier 1 is the strongest and tier 5 the weakest. A file cannot set a tier, pseudonymization, a budget or an audit rule.

**Refusal.** A file may mark an item `optional`; then the turn runs without it and a line says what was left out.

**Records.** A saved version is never edited. The `chat.message_sent` audit row is the one full record of an agent turn. It carries ids, versions and what was used, as the gateway reported it, with a name and fingerprint for every part of the prompt. No agent, skill or prompt text enters it. So the claim is "the record says which", not "you can re-read the prompt": a past turn's text can be read back only for agent versions and the LQ.AI prompt.

The reply row gains the agent's id, its version, and how the reply ended. Its stored cost stays the chat model's; the record lists the turn's embedding and judge costs by kind beside it. A refused turn has an audit row that names the agent, and saves nothing else. Agents are not announced as usable until all of these records are on `main`.

Ruled 13 November: verified citations carry over to agent turns; a turn that fails part-way, or whose pause runs out, leaves a reply and a record, written together; a version that ran in a matter is retired, not deleted, while the matter is open (annex M).

**Who can read the record.** In Stage 1, only someone with access to the audit log; a chat's owner sees the names of loaded skills under each reply. Reading the record through the receipts call is a slice of its own, after Stage 1 is announced and before agents turn on for every install (ruled 26 November).

Detail, with the code read: [annex B](2026-11-agent-builder-annexes.md#b-how-a-turn-is-built-and-what-is-recorded).

## Where the rest is

- **Slots, stages, the Stage 1 slice table, the exit test, dates, risks, what is not in this plan, and Slice 0:** [annex I](2026-11-agent-builder-annexes.md#i-slots-stages-dates-and-this-week). The maintainer's rulings on the build are B1 to B74. The slices are not re-cut for any since 26 November, and Stages 2 to 4 are not re-sized.
- **The builder screen, drawn, and how a person builds an agent on it:** [annex C](2026-11-agent-builder-annexes.md#c-slices-for-stages-2-to-4-the-history-tool-and-contributed-agents).
- **The commitments and six passages of the turn, in full:** [annex M](2026-11-agent-builder-annexes.md#m-the-main-plans-fuller-text).
- **What changed since draft 4, ruling by ruling:** [annex J](2026-11-agent-builder-annexes.md#j-changes-since-draft-4).
- **Glossary:** [annex K](2026-11-agent-builder-annexes.md#k-glossary).
- **What this draft decided, with each alternative declined:** [annex L](2026-11-agent-builder-annexes.md#l-decided-in-this-draft).

## Open questions for the maintainer

Numbers are kept from earlier drafts. Settled and moved to annex J: 2, 4, 5, 7 to 11, 14, 18 to 22, 24, 25, 28 to 40, 47 and 51.

- **1.** How many days a month go to this plan? At 8 a month Stage 1 ends in mid-August 2027, more than three months after the roadmap's Candidate train (30 April). Slice 0 and the first five slices were written in four days, against nine at the plan's rate, and then waited on review, rulings and the ADR. Should the dates be re-based once one has merged?
- **3.** Who, besides the maintainer, can review interface slices? It decides whether any of the nine Stage 1 screens can go to a contributor.
- **6.** On a pseudonymizing route, should the gateway cover and restore per tool (risk 3)?
- **12.** How is a `plan`'s approval recorded? It lives in the chat, on the sub-agents track (ruled 12 November).
- **13.** Turning the operator's setting on gives every user on the install the default agent, and after the release that follows Stage 1 every chat has one. Should a user be able to opt out?
- **15.** Where is a dismissed "newer version" notice remembered: server or browser?
- **16.** Does the stock `gateway.yaml.example` change its `local` model to Gemma 4, on which Slice 0 ran? A separate security-path change.
- **17.** The file's name for the rounds limit (`limits.max_tool_calls` today).

Questions asked by the build-plan session, whose sizes assume its recommended answers, moved to [annex I](2026-11-agent-builder-annexes.md#open-questions-from-the-build-plan-session) on 26 November with their numbers: 23, 26, 27, 45, 46, 48, 49 and 50. Questions 57 and 58 are there too.

Raised by the rulings of 13 November, reworded for those of 26 November, and not put to the maintainer:

- **41.** Removing the old chat path has no slice, size or date. It now waits for the second ADR. Where does it sit against the ruled order, and who sizes it?
- **42.** The ADR is split in two, and the first is tabled on 13 December (ruled 26 November). When is the second tabled, and what must be true first?
- **43.** Does "experimental" come off when agents turn on for every install? Is the untested risk that a small local model does not call tools a named blocker, once there is no server-side knowledge fetch to fall back on? For the second ADR.
- **44.** What does the second ADR say about ADRs 0025 (a breaking change) and 0031 (API-only clients)? And what is a New harness run once every chat turn has an agent?

Raised on 26 November and not put to the maintainer:

- **52.** The redesign's second-stage message box. Six chat screens wait for it, it has no pull request, and Stage 1's end depends on it. Whose days build it, and when?
- **53.** What did the maintainer dislike in the builder screen? Until he says, Stage 2's builder cannot be drawn, and Stage 2 cannot be sized.
- **54.** Who may change the LQ.AI system prompt's text, and how is a change reviewed?
- **55.** How does the browser learn that agents are switched on? No slice covers it; the operator's switch is now ruled.
- **56.** A chat on an old default version whose file has no knowledge search keeps the old server-side fetch until it is moved. Until when: the withdrawal of that version, or the removal of the old chat path?

Ten smaller open items, most owned by a slice or by the maintainer, are in [annex I](2026-11-agent-builder-annexes.md#open-items-with-an-owner).

**Decided in this draft:** 50 items, each with the alternative declined, are in [annex L](2026-11-agent-builder-annexes.md#l-decided-in-this-draft). Confirm each.
