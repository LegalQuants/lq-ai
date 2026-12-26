import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatComposer } from "@/components/chatPanel/ChatComposer";
import type { ChatDomain } from "@/components/chatPanel/chatPanelTypes";
import { AddinChatPanel } from "@/features/addinChat/AddinChatPanel";
import { withLiveDocument } from "@/features/addinChat/withLiveDocument";
import type { ChatToolCallPart } from "@/lib/chat/chatTypes";
import type { LiveDocument } from "@/features/addinChat/useLiveDocument";
import { apiRequest } from "@/services/apiClient";
import { documentEditsConnection } from "@/services/documentEditsConnection";
import { resetStoreForTests, selectedSkillNamesAtom, skillInputDefsAtom, store } from "@/store";
import {
  readActiveWordForEditing,
  readActiveWordSelectionAnchor,
  watchWordSelection,
} from "@/word/WordDocx";
import type { DocumentEditsCreate } from "@/lib/liveDocument/documentEdits";

// Drive the real panel, session, approval cards, request serializer and OOXML adapter.
// Keep the rich text editor, Office host and HTTP server outside this test.
vi.mock("@/services/apiClient", () => ({ apiRequest: vi.fn() }));
vi.mock("@/features/addinChat/useRevisionAuthor", () => ({ useRevisionAuthor: () => "Reviewer" }));
vi.mock("@/word/WordDocx", async (original) => ({
  ...(await original<typeof import("@/word/WordDocx")>()),
  readActiveWordSelectionAnchor: vi.fn(),
  watchWordSelection: vi.fn(() => () => undefined),
}));
type Composer = Parameters<typeof ChatComposer>[0];
let composer: Composer;
vi.mock("@/components/chatPanel/ChatComposer", () => ({
  ChatComposer: (props: Composer) => {
    composer = props;
    return null;
  },
}));

const domain: ChatDomain<null> = { id: "test", createTools: () => [], toContext: () => null };
const original = "Buyer pays Buyer";
function file(text = original) {
  return (
    '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">' +
    '<pkg:part pkg:name="/word/document.xml"><pkg:xmlData>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    [text, "Monthly"].map((p) => "<w:p><w:r><w:t>" + p + "</w:t></w:r></w:p>").join("") +
    "</w:body></w:document></pkg:xmlData></pkg:part></pkg:package>"
  );
}

const empty = { content: "Next answer", proposal: { reason: "", operations: [] }, errors: [] };
const selection = {
  first: 0,
  last: 0,
  firstInTable: false,
  lastInTable: false,
  text: "Buyer",
  occurrence: 1,
};
const api = vi.mocked(apiRequest);
const sent = vi.fn();
const enhance = vi.fn(async () => "Enhanced");
let root: Root;
let pane: HTMLDivElement;
let xml: string;
let writeBarrier: Promise<void> | undefined;
let readBarrier: Promise<void> | undefined;
let readFailure: boolean;
let trackingMode: string;
let failRestore: boolean;
const trackingWrites = vi.fn();
let currentLogin: boolean;
const isCurrentLogin = () => currentLogin;
let beforeWrite: Promise<void> | undefined;
const insert = vi.fn((updated: string) => {
  xml = updated;
});
const read = vi.fn(() => {
  if (readFailure) throw new Error("read failed");
  return { value: xml };
});
const paragraphs = async () => (await readActiveWordForEditing()).paragraphs.map((p) => p.text);
const send = (text = "Review terms") =>
  act(async () => {
    composer.onSend(text, sent);
  });
const button = (name: string) => {
  const found = Array.from(pane.querySelectorAll("button")).find(
    (b) => (b.ariaLabel || b.textContent) === name
  );
  if (!found) throw new Error("Missing button " + name + " in " + pane.textContent);
  return found;
};
const click = (name: string) => act(async () => button(name).click());
const body = (call: number): DocumentEditsCreate =>
  JSON.parse(String(api.mock.calls[call][1]?.body));
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetStoreForTests();
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { value: vi.fn(), configurable: true });
  xml = file();
  readFailure = false;
  trackingMode = "TrackAll";
  failRestore = false;
  currentLogin = true;
  beforeWrite = undefined;
  writeBarrier = undefined;
  readBarrier = undefined;
  vi.stubGlobal("Word", {
    run: async (callback: (ctx: unknown) => Promise<unknown>) => {
      let writing = false;
      let sync = 0;
      let queuedMode: string | undefined;
      return callback({
        document: {
          get changeTrackingMode() {
            return trackingMode;
          },
          set changeTrackingMode(mode: string) {
            trackingWrites(mode);
            queuedMode = mode;
          },
          load: vi.fn(),
          body: {
            getOoxml: read,
            insertOoxml: (updated: string) => {
              writing = true;
              insert(updated);
            },
          },
        },
        sync: async () => {
          if (++sync === 3 && writing && failRestore) throw new Error("Restore failed");
          if (queuedMode !== undefined) trackingMode = queuedMode;
          if (writing) await writeBarrier;
          else if (insert.mock.calls.length) await readBarrier;
          else await beforeWrite;
        },
      });
    },
    ChangeTrackingMode: { off: "Off" },
    InsertLocation: { replace: "Replace" },
  });
  vi.mocked(readActiveWordSelectionAnchor).mockResolvedValue(selection);
  api.mockReset().mockResolvedValue(empty);
  pane = document.createElement("div");
  document.body.append(pane);
  root = createRoot(pane);
});
afterEach(() => {
  act(() => root.unmount());
  pane.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

async function mount(withSelection = false) {
  await act(async () =>
    root.render(
      <MantineProvider env="test">
        <AddinChatPanel
          domain={domain}
          documentDomainId="word"
          isCurrentLogin={isCurrentLogin}
          value={null}
          onChange={() => {}}
          selectionChip={withSelection}
          connection={documentEditsConnection}
          enhance={{ run: enhance }}
        />
      </MantineProvider>
    )
  );
}

async function propose() {
  api.mockImplementationOnce(async (_path, init) => {
    const request: DocumentEditsCreate = JSON.parse(String(init?.body));
    const [first, second] = request.document.blocks;
    const replace = (occurrence: number, replacement: string) => ({
      kind: "replace",
      paragraph: first.id,
      find: "Buyer",
      occurrence,
      replace: replacement,
    });
    return {
      content:
        "Proposed wording: Private alternative. ![Reply image](https://example.invalid/load)",
      errors: [{ operation: 5, message: "![Error image](https://example.invalid/error)" }],
      proposal: {
        reason: "Four changes",
        operations: [
          replace(1, "Seller"),
          replace(2, "Client"),
          replace(1, "Private alternative"),
          { kind: "rewrite", paragraph: second.id, text: "Quarterly" },
        ],
      },
    };
  });
  await send();
  expect(pane.textContent).toContain("Four changes");
  expect(insert).not.toHaveBeenCalled();
}

it("retries a failed initial Word read before watching the selection", async () => {
  readFailure = true;
  await mount(true);
  expect(pane.textContent).toContain("Could not read the document");
  expect(watchWordSelection).not.toHaveBeenCalled();
  expect(readActiveWordSelectionAnchor).not.toHaveBeenCalled();
  readFailure = false;
  await click("Try again");
  expect(pane.textContent).not.toContain("Could not read the document");
  expect(watchWordSelection).toHaveBeenCalledOnce();
  expect(composer.chips).toHaveLength(1);
  expect(api).not.toHaveBeenCalled();
});

it("blocks reads and writes for a replaced login, including during Word sync", async () => {
  await mount();
  await propose();
  const sync = deferred();
  beforeWrite = sync.promise;
  await click("Apply change 1 now");
  const reads = read.mock.calls.length;
  currentLogin = false;
  await act(async () => sync.resolve());
  expect(pane.textContent).toContain("sign-in session changed");
  await send("Old pane");
  await click("Apply");
  expect(api).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledTimes(reads);
  expect(insert).not.toHaveBeenCalled();
});

it("holds row, batch, reject, clear, regenerate and send through both sync points", async () => {
  await mount();
  await propose();
  expect(pane.textContent).toContain("Reply image");
  expect(pane.textContent).toContain("Error image");
  expect(pane.querySelector("img, [src], link[rel=preload]")).toBeNull();
  const write = deferred(),
    readback = deferred();
  writeBarrier = write.promise;
  readBarrier = readback.promise;
  const row = button("Apply change 1 now");
  const apply = button("Apply");
  const reject = button("Reject");
  const regenerate = button("Regenerate response");
  const compete = () => {
    row.click();
    apply.click();
    reject.click();
    regenerate.click();
    composer.commandContext.clear();
    composer.onSend("Blocked", sent);
    void composer.enhance!.run("Blocked", { modelId: "" });
  };
  await act(async () => {
    row.click();
    compete();
  });
  expect(insert).toHaveBeenCalledOnce();
  expect(pane.querySelector("[inert]")).toBeTruthy();
  const reads = read.mock.calls.length;
  await act(async () => write.resolve());
  expect(read).toHaveBeenCalledTimes(reads + 1);
  await act(async () => {
    compete();
  });
  expect(api).toHaveBeenCalledOnce();
  expect(insert).toHaveBeenCalledOnce();
  expect(sent).toHaveBeenCalledOnce();
  expect(enhance).not.toHaveBeenCalled();
  await act(async () => readback.resolve());
  expect(pane.textContent).toContain("1 applied already");
  expect(pane.textContent).not.toContain("Rejected");
  expect(await paragraphs()).toEqual(["Seller pays Buyer", "Monthly"]);
  await send("Next question");
  expect(body(1).history).toEqual([{ role: "user", text: "Review terms" }]);
  expect(JSON.stringify(body(1))).not.toMatch(/Private alternative|Error image|operations|outcome/);
  await click("Reject");
  expect(pane.textContent).toContain("1 applied · rest rejected");
  expect(insert).toHaveBeenCalledOnce();
});

it("holds the same guard when prompt enhancement starts first", async () => {
  await mount();
  await propose();
  const wait = deferred();
  enhance.mockImplementationOnce(async () => {
    await wait.promise;
    return "Updated draft";
  });
  const result = composer.enhance!.run("New draft", { modelId: "" });
  await click("Apply");
  await click("Reject");
  await send("Competing turn");
  expect(insert).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledOnce();
  expect(pane.textContent).toContain("Awaiting approval");
  wait.resolve();
  expect(await result).toBe("Updated draft");
  await click("Reject");
  expect(pane.textContent).toContain("Rejected");
});

it.each(["individual", "batch"])(
  "rebases repeated occurrences for %s approvals and isolates a consumed match",
  async (mode) => {
    await mount();
    await propose();
    await click("Apply change 1 now");
    if (mode === "individual") await click("Apply change 2 now");
    await click("Apply");
    expect(await paragraphs()).toEqual(["Seller pays Client", "Quarterly"]);
    expect(pane.textContent).toContain("3 of 4 applied");
    expect(pane.textContent).toContain("Change 3 skipped");
    expect(insert).toHaveBeenCalledTimes(mode === "individual" ? 3 : 2);
    expect(xml).toContain('w:author="Reviewer"');
  }
);

it.each(["individual", "batch", "single then group"])(
  "preserves an approved selection against a later rewrite or deletion (%s)",
  async (mode) => {
    xml = file("Buyer pays monthly");
    await mount(true);
    api.mockImplementationOnce(async (_path, init) => {
      const request: DocumentEditsCreate = JSON.parse(String(init?.body));
      const [first, second] = request.document.blocks;
      return {
        ...empty,
        proposal: {
          reason: "Review payment",
          operations: [
            { kind: "replace", selection: request.selection!.id, replace: "Seller" },
            { kind: "rewrite", paragraph: first.id, text: "Buyer pays quarterly" },
            { kind: "deleteParagraph", paragraph: first.id },
            { kind: "replace", paragraph: first.id, find: "pays", replace: "bills" },
            { kind: "rewrite", paragraph: second.id, text: "Quarterly" },
          ],
        },
      };
    });
    await send();
    expect(body(0).selection).toMatchObject({ find: "Buyer", occurrence: 1 });
    const boxes = pane.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => boxes[4].click());
    if (mode !== "batch") await click("Apply change 1 now");
    if (mode === "individual") {
      await click("Apply change 2 now");
      await click("Apply change 3 now");
      expect(await paragraphs()).toEqual(["Seller pays monthly", "Monthly"]);
      expect(insert).toHaveBeenCalledOnce();
      expect(pane.textContent).toContain("already changed");
      await click("Apply change 4 now");
    }
    await click("Apply");
    expect(await paragraphs()).toEqual(["Seller bills monthly", "Monthly"]);
    expect(pane.textContent).toContain("2 of 5 applied");
    expect(pane.textContent).toMatch(/Change 2 skipped.*already changed/);
    expect(pane.textContent).toMatch(/Change 3 skipped.*already changed/);
    expect(pane.textContent).toContain("Left out of the approval");
    expect(insert).toHaveBeenCalledTimes(mode === "batch" ? 1 : 2);
  }
);

it.each(["Apply change 1 now", "Apply"])(
  "requires the original tracking mode after only the restoration sync fails on %s",
  async (label) => {
    trackingMode = "TrackMineOnly";
    await mount();
    await propose();
    failRestore = true;
    await click(label);
    expect(trackingMode).toBe("Off");
    expect(pane.textContent).toContain("Unverified");
    expect(pane.textContent).toContain("TrackMineOnly");
    expect((await paragraphs())[0]).toMatch(/^Seller pays/);
    await click("Check again");
    expect(pane.textContent).toContain("Unverified");
    trackingMode = "TrackAll";
    await click("Check again");
    expect(pane.textContent).toContain("TrackMineOnly");
    await send("Still blocked");
    expect(api).toHaveBeenCalledOnce();
    trackingMode = "TrackMineOnly";
    await click("Check again");
    expect(pane.textContent).not.toContain("Unverified");
    expect(pane.textContent).toContain(label === "Apply" ? "3 of 4 applied" : "1 applied already");
    expect(trackingWrites.mock.calls).toEqual([["Off"], ["TrackMineOnly"]]);
    expect(insert).toHaveBeenCalledOnce();
  }
);

it.each(["Apply change 1 now", "Apply"])(
  "only reads to reconcile a failed readback after %s",
  async (label) => {
    await mount();
    await propose();
    const write = deferred();
    writeBarrier = write.promise;
    await click(label);
    readFailure = true;
    await act(async () => write.resolve());
    expect(pane.textContent).toContain("Unverified");
    expect(pane.textContent).not.toMatch(/Not applied|Failed|Rejected/);
    expect(pane.querySelector('[aria-label^="Apply change"]')).toBeNull();
    await send("Blocked");
    await click("Regenerate response");
    await click("Check again");
    expect(api).toHaveBeenCalledOnce();
    expect(insert).toHaveBeenCalledOnce();
    readFailure = false;
    const written = xml;
    xml = file();
    await click("Check again");
    expect(pane.textContent).toContain("Unverified");
    xml = written;
    await click("Check again");
    expect(pane.textContent).not.toContain("Unverified");
    if (label === "Apply") expect(pane.textContent).toContain("3 of 4 applied");
    else {
      expect(pane.textContent).toContain("1 applied already");
      await click("Reject");
    }
    expect(insert).toHaveBeenCalledOnce();
  }
);

it("keeps blocked skill drafts and chips out of history, including while definitions load", async () => {
  await mount(true);
  const chips = composer.chips;
  expect(chips).toHaveLength(1);
  store.set(selectedSkillNamesAtom, ["review"]);
  await send("private draft");
  expect(pane.textContent).toContain("inputs aren’t available");
  store.set(skillInputDefsAtom, { review: [{ name: "party", required: true }] });
  await send("second private draft");
  expect(pane.textContent).toContain("review needs party");
  expect(sent).not.toHaveBeenCalled();
  expect(composer.chips).toEqual(chips);
  expect(api).not.toHaveBeenCalled();
  store.set(selectedSkillNamesAtom, []);
  await send("Allowed");
  expect(body(0).instruction).toBe("Allowed");
  expect(body(0).history).toBeUndefined();
  expect(body(0).selection).toMatchObject({ occurrence: 1 });
  expect(sent).toHaveBeenCalledOnce();
  expect(composer.chips).toHaveLength(0);
});

it("detects a move between identical words, and refuses stale Send and Regenerate without losing context", async () => {
  await mount(true);
  const shown = composer.chips;
  vi.mocked(readActiveWordSelectionAnchor).mockResolvedValue({ ...selection, occurrence: 2 });
  await send();
  expect(pane.textContent).toContain("Reselect");
  expect(composer.chips).toEqual(shown);
  expect(sent).not.toHaveBeenCalled();
  expect(api).not.toHaveBeenCalled();
  vi.useFakeTimers();
  await act(async () => {
    vi.mocked(watchWordSelection).mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(310);
  });
  vi.useRealTimers();
  expect(composer.chips?.[0].key).not.toBe(shown?.[0].key);
  await send();
  expect(body(0).selection).toMatchObject({ occurrence: 2 });
  xml = file("Buyer pays Buyer tomorrow");
  await click("Regenerate response");
  expect(api).toHaveBeenCalledOnce();
  expect(pane.textContent).toContain("Next answer");
  expect(pane.textContent).toContain("Reselect");
  await act(async () => composer.commandContext.clear());
  expect(pane.textContent).not.toContain("Next answer");
  await send("New conversation");
  expect(body(1).history).toBeUndefined();
  expect(body(1).selection).toBeUndefined();
});

it("refuses an unlocatable repeated occurrence instead of widening to a paragraph", async () => {
  vi.mocked(readActiveWordSelectionAnchor).mockResolvedValue({
    ...selection,
    occurrence: undefined,
  });
  await mount(true);
  await send();
  expect(api).not.toHaveBeenCalled();
  expect(composer.chips).toHaveLength(1);
  expect(sent).not.toHaveBeenCalled();
});

it("drops only the regenerated proposal, then releases all reviews and targets on clear", async () => {
  const snapshot = { paragraphs: [{ index: 0, id: "a", text: original }] };
  const live: LiveDocument = {
    canAccess: isCurrentLogin,
    current: () => snapshot,
    read: async () => snapshot,
    author: () => "Reviewer",
    selections: new Map([["s1", { kind: "text", paragraph: "a", find: "Buyer", occurrence: 1 }]]),
  };
  const chat = withLiveDocument("word", domain, live);
  const [tool] = chat.createTools({ get: () => null, apply: () => ({ ok: true }) });
  const input = {
    reason: "Update",
    operations: [{ kind: "rewrite", paragraph: "a", text: "Replacement" }],
  };
  const proposal = (id: string): ChatToolCallPart => ({
    type: "tool-call",
    id,
    name: tool.name,
    input,
    state: "approval-requested",
  });
  const first = proposal("first");
  const second = proposal("second");
  chat.onProposal!(first);
  chat.onProposal!(second);
  chat.discard!([{ id: "reply", role: "assistant", parts: [second] }], false);
  await expect(tool.execute(input, { toolCallId: "second" })).rejects.toThrow(
    "no longer available"
  );
  expect(live.selections.size).toBe(1);
  // Only a still-active review can check for a pending write.
  await expect(tool.execute(input, { toolCallId: "first", action: "check" })).rejects.toThrow(
    "no write to check"
  );
  chat.discard!([], true);
  expect(live.selections.size).toBe(0);
  await expect(tool.execute(input, { toolCallId: "first" })).rejects.toThrow("no longer available");
  expect(insert).not.toHaveBeenCalled();
});
