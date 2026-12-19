// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentPolicy } from "@/lib/chat/attachments";
import { useAttachments } from "@/components/chatPanel/useAttachments";

// The upload lifecycle with uploads the test controls, so cancelling mid-upload and
// a late result arriving after removal can be checked, not just the happy path.

type Pending = {
  file: File;
  signal: AbortSignal;
  resolve: (v: { id: string; tokens?: number }) => void;
  reject: (e: unknown) => void;
};

let container: HTMLDivElement;
let root: Root;
let pending: Pending[];
let hook: ReturnType<typeof useAttachments>;
let removed: string[];

const policy: AttachmentPolicy = {
  maxFiles: 2,
  remove: (id) => removed.push(id),
  upload: (file, signal) =>
    new Promise((resolve, reject) => {
      pending.push({ file, signal, resolve, reject });
    }),
};

const Harness = ({ value }: { value: AttachmentPolicy | undefined }) => {
  hook = useAttachments(value);
  return null;
};

const mount = () => act(async () => root.render(<Harness value={policy} />));
const mountWithoutFiles = () => act(async () => root.render(<Harness value={undefined} />));

const file = (name: string) => new File(["hello"], name, { type: "text/plain" });
const add = (...files: File[]) => act(async () => hook.addFiles(files));
const status = () => hook.items.map((item) => `${item.label}:${item.status}`);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  pending = [];
  removed = [];
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("useAttachments", () => {
  it("shows a chip as soon as a file is added, before the upload finishes", async () => {
    await mount();
    await add(file("a.txt"));
    expect(status()).toEqual(["a.txt:processing"]);
    expect(hook.items[0].source).toBe("user");
    expect(hook.items[0].kind).toBe("upload");
  });

  it("turns the chip ready, with the server's id and token count, when the upload finishes", async () => {
    await mount();
    await add(file("a.txt"));
    await act(async () => pending[0].resolve({ id: "srv-1", tokens: 42 }));
    expect(status()).toEqual(["a.txt:ready"]);
    expect(hook.items[0]).toMatchObject({ id: "srv-1", tokens: 42 });
  });

  it("shows the failure on the chip when the upload fails", async () => {
    await mount();
    await add(file("a.txt"));
    await act(async () => pending[0].reject(new Error("Disk full")));
    expect(status()).toEqual(["a.txt:error"]);
    expect(hook.items[0].error).toBe("Disk full");
  });

  it("gives a plain message when the failure carries none", async () => {
    await mount();
    await add(file("a.txt"));
    await act(async () => pending[0].reject("nope"));
    expect(hook.items[0].error).toBe("The upload failed.");
  });

  it("cancels an upload when its chip is removed, and ignores a result that arrives late", async () => {
    await mount();
    await add(file("a.txt"));
    const [upload] = pending;
    expect(upload.signal.aborted).toBe(false);
    await act(async () => hook.remove(hook.items[0].id));
    expect(upload.signal.aborted).toBe(true);
    expect(hook.items).toEqual([]);
    await act(async () => upload.resolve({ id: "late" }));
    expect(hook.items).toEqual([]);
  });

  it("tells the parent to let go of a removed file it holds, and of a late result", async () => {
    await mount();
    await add(file("a.txt"), file("b.txt"));
    await act(async () => pending[0].resolve({ id: "stored-a" }));
    await act(async () => hook.remove("stored-a"));
    expect(removed).toEqual(["stored-a"]);

    await act(async () => hook.remove(hook.items[0].id));
    expect(removed).toEqual(["stored-a"]);
    await act(async () => pending[1].resolve({ id: "stored-b" }));
    expect(removed).toEqual(["stored-a", "stored-b"]);
  });

  it("lets go of every stored file when the chat is cleared", async () => {
    await mount();
    await add(file("a.txt"), file("b.txt"));
    await act(async () => pending[0].resolve({ id: "stored-a" }));
    await act(async () => hook.clear());
    expect(removed).toEqual(["stored-a"]);
    expect(pending[1].signal.aborted).toBe(true);
  });

  it("does not report a cancelled upload as an error", async () => {
    await mount();
    await add(file("a.txt"));
    await act(async () => hook.remove(hook.items[0].id));
    await act(async () => pending[0].reject(new DOMException("Aborted", "AbortError")));
    expect(hook.items).toEqual([]);
  });

  it("cancels uploads still running when the chat goes away", async () => {
    await mount();
    await add(file("a.txt"), file("b.txt"));
    const signals = pending.map((p) => p.signal);
    act(() => root.unmount());
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    root = createRoot(container);
  });

  it("keeps the files that were allowed and reports the rest", async () => {
    await mount();
    await add(file("a.txt"), file("b.txt"), file("c.txt"));
    expect(hook.items.map((item) => item.label)).toEqual(["a.txt", "b.txt"]);
    expect(hook.problems).toHaveLength(1);
    expect(hook.problems[0]).toContain("c.txt");
  });

  it("counts earlier drops toward the limit", async () => {
    await mount();
    await add(file("a.txt"), file("b.txt"));
    await add(file("c.txt"));
    expect(hook.items).toHaveLength(2);
    expect(hook.problems[0]).toContain("at most 2 files");
  });

  it("clears the complaints when the next batch is clean, or on dismiss", async () => {
    await mount();
    await add(file("a.txt"), file("b.txt"), file("c.txt"));
    expect(hook.problems).toHaveLength(1);
    await act(async () => hook.dismissProblems());
    expect(hook.problems).toEqual([]);

    await act(async () => hook.remove(hook.items[0].id));
    await add(file("d.txt"));
    expect(hook.problems).toEqual([]);
  });

  it("does nothing when the chat takes no files", async () => {
    await mountWithoutFiles();
    await add(file("a.txt"));
    expect(hook.items).toEqual([]);
    expect(hook.problems).toEqual([]);
  });
});
