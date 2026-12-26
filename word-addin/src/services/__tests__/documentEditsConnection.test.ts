import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/apiClient", () => ({ apiRequest: vi.fn() }));

import type { ChatEvent, ChatRequest } from "@/lib/chat/chatTypes";
import { apiRequest } from "@/services/apiClient";
import { documentEditsConnection } from "@/services/documentEditsConnection";
import {
  keepSkillsOnAtom,
  resetStoreForTests,
  selectedSkillNamesAtom,
  skillInputDefsAtom,
  skillInputValuesAtom,
  skillsAtom,
  store,
} from "@/store";

const request: ChatRequest = {
  domainId: "word-document",
  messages: [{ id: "u1", role: "user", parts: [{ type: "text", content: "Review it" }] }],
  settings: { modelId: "haiku-4-5" },
  subject: {
    domain: null,
    document: { blocks: [{ id: "a1", text: "Clause one." }] },
    selections: {},
  },
  items: [],
  tools: [],
};

const collect = async () => {
  const events: ChatEvent[] = [];
  for await (const event of documentEditsConnection.send(request, new AbortController().signal))
    events.push(event);
  return events;
};

const sentBody = () => JSON.parse(String(vi.mocked(apiRequest).mock.calls[0][1]?.body));

describe("documentEditsConnection", () => {
  beforeEach(() => {
    resetStoreForTests();
    store.set(skillInputDefsAtom, { review: [], plain: [] });
    vi.mocked(apiRequest).mockReset();
    vi.mocked(apiRequest).mockResolvedValue({
      content: "Done.",
      proposal: { reason: "", operations: [] },
      errors: [],
    });
  });

  it("does not clear the next account’s skills when a previous response arrives", async () => {
    store.set(selectedSkillNamesAtom, ["review"]);
    const old = collect();
    resetStoreForTests();
    store.set(skillInputDefsAtom, { review: [], plain: [] });
    store.set(selectedSkillNamesAtom, ["new-skill"]);
    expect(await old).toEqual([]);
    expect(store.get(selectedSkillNamesAtom)).toEqual(["new-skill"]);
  });

  it("cannot regenerate with the previous account's captured fields after a reset", async () => {
    store.set(selectedSkillNamesAtom, ["review"]);
    store.set(skillInputValuesAtom, { review: { party: "Old account" } });
    const turn = documentEditsConnection.prepare!();
    resetStoreForTests();
    store.set(selectedSkillNamesAtom, ["new"]);
    const events = turn.regenerate(request, new AbortController().signal);
    expect((await events[Symbol.asyncIterator]().next()).done).toBe(true);
    expect(apiRequest).not.toHaveBeenCalled();
    expect(store.get(selectedSkillNamesAtom)).toEqual(["new"]);
  });

  it("posts the instruction and the document to document-edits, with no skill fields", async () => {
    await collect();
    expect(vi.mocked(apiRequest).mock.calls[0][0]).toBe("/word-addin/document-edits");
    const body = sentBody();
    expect(body).toEqual({
      instruction: "Review it",
      document: { blocks: [{ id: "a1", text: "Clause one." }] },
      model: "haiku-4-5",
    });
    expect(body).not.toHaveProperty("skills");
    expect(body).not.toHaveProperty("skillInputs");
  });

  it("sends the row's skills with their inputs, leaving an empty document input to the server", async () => {
    store.set(selectedSkillNamesAtom, ["nda-review"]);
    store.set(skillInputDefsAtom, {
      "nda-review": [
        { name: "document", type: "document", required: true },
        { name: "party", type: "text", required: true },
      ],
    });
    store.set(skillInputValuesAtom, { "nda-review": { party: "Acme" } });

    expect(await collect()).toEqual([{ type: "text", delta: "Done." }]);
    expect(sentBody()).toMatchObject({
      skills: ["nda-review"],
      skillInputs: { "nda-review": { party: "Acme" } },
    });
  });

  it("clears the skill row once answered, unless Keep skills on is set", async () => {
    store.set(selectedSkillNamesAtom, ["plain"]);
    store.set(skillInputValuesAtom, { plain: { note: "x" } });
    await collect();
    expect(store.get(selectedSkillNamesAtom)).toEqual([]);
    expect(store.get(skillInputValuesAtom)).toEqual({});

    store.set(keepSkillsOnAtom, true);
    store.set(selectedSkillNamesAtom, ["plain"]);
    await collect();
    expect(store.get(selectedSkillNamesAtom)).toEqual(["plain"]);
  });

  it("keeps the skill row when the request fails", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("502"));
    store.set(selectedSkillNamesAtom, ["plain"]);
    await expect(collect()).rejects.toThrow("502");
    expect(store.get(selectedSkillNamesAtom)).toEqual(["plain"]);
  });

  it("stops before sending when a required input is empty, naming the skill by its title", async () => {
    store.set(skillsAtom, [
      { name: "nda-review", version: "1", scope: "builtin", title: "NDA Review" },
    ]);
    store.set(selectedSkillNamesAtom, ["nda-review"]);
    store.set(skillInputDefsAtom, {
      "nda-review": [{ name: "party", type: "text", required: true }],
    });

    expect(() => documentEditsConnection.prepare!()).toThrow("NDA Review needs party");
    await expect(collect()).rejects.toThrow("NDA Review needs party");
    expect(apiRequest).not.toHaveBeenCalled();
    expect(store.get(selectedSkillNamesAtom)).toEqual(["nda-review"]);
  });

  it("blocks an attached skill until its input schema loads", () => {
    store.set(selectedSkillNamesAtom, ["pending"]);
    expect(() => documentEditsConnection.prepare!()).toThrow("inputs aren’t available");
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("turns the proposal into one propose_document_edits call, noting operations it couldn't use", async () => {
    const operations = [{ kind: "rewrite", paragraph: "a1", text: "Clause 1." }];
    vi.mocked(apiRequest).mockResolvedValue({
      content: "Renumbered it.",
      proposal: { reason: "Numbering.", operations },
      errors: [{ operation: 1, message: 'There is no paragraph "zz" in the document.' }],
    });
    const events = await collect();
    expect(events).toEqual([
      {
        type: "text",
        localOnly: true,
        delta:
          'Renumbered it.\n\n> Proposed edit 2 couldn\'t be used: There is no paragraph "zz" in the document.',
      },
      {
        type: "tool-call",
        id: expect.any(String),
        name: "propose_document_edits",
        input: { reason: "Numbering.", operations },
      },
    ]);
  });

  it("refuses a response that isn't a document-edits body", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ content: "Done.", citations: [] });
    await expect(collect()).rejects.toThrow("proposal must be an object.");
  });
});
