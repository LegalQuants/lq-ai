import { useCallback, useEffect, useRef, useState } from "react";
import { type AttachmentPolicy, checkFiles } from "@/lib/chat/attachments";
import type { ContextItem } from "@/components/chatPanel/chatPanelTypes";

type Entry = { key: string; controller: AbortController; item: ContextItem };

const describeError = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "The upload failed.";

// The files a user has added to this chat, as context items. Adding one makes a
// chip straight away (so a drop visibly does something), runs the parent's upload
// in the background, and turns the chip ready or failed when it settles. Removing
// a chip mid-upload cancels it.
export const useAttachments = (policy: AttachmentPolicy | undefined) => {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const counter = useRef(0);

  // Read inside callbacks so they can stay stable.
  const live = useRef({ policy, entries });
  live.current = { policy, entries };

  const patch = useCallback((key: string, change: Partial<ContextItem>) => {
    setEntries((current) =>
      current.map((entry) =>
        entry.key === key ? { ...entry, item: { ...entry.item, ...change } } : entry
      )
    );
  }, []);

  const addFiles = useCallback(
    (files: ReadonlyArray<File>, position = 0) => {
      const { policy, entries } = live.current;
      if (!policy || files.length === 0) return;

      const { accepted, problems: refused } = checkFiles(files, policy, entries.length);
      // A new batch replaces the last batch's complaints, so a good drop clears them.
      setProblems(refused);

      const added = accepted.map((file) => {
        const key = `upload-${++counter.current}`;
        const controller = new AbortController();
        const item: ContextItem = {
          id: key,
          kind: "upload",
          label: file.name,
          mimeType: file.type || undefined,
          source: "user",
          position,
          status: "processing",
        };
        return { file, entry: { key, controller, item } satisfies Entry };
      });
      if (added.length === 0) return;
      setEntries((current) => [...current, ...added.map(({ entry }) => entry)]);

      for (const { file, entry } of added) {
        policy
          .upload(file, entry.controller.signal)
          .then((result) => {
            // Removed while it was uploading: the parent stored it anyway, so let it go.
            if (entry.controller.signal.aborted) {
              live.current.policy?.remove?.(result.id);
              return;
            }
            patch(entry.key, {
              id: result.id,
              tokens: result.tokens,
              text: result.text,
              detail: result.detail,
              status: "ready",
            });
          })
          .catch((error) => {
            if (entry.controller.signal.aborted) return;
            patch(entry.key, { status: "error", error: describeError(error) });
          });
      }
    },
    [patch]
  );

  // The parent is told only about a file it holds: one still uploading is cancelled instead,
  // and one that failed was never stored.
  const release = (entry: Entry) => {
    if (entry.item.status === "ready") live.current.policy?.remove?.(entry.item.id);
    else entry.controller.abort();
  };

  const remove = useCallback((itemId: string) => {
    const gone = live.current.entries.find((entry) => entry.item.id === itemId);
    if (!gone) return;
    release(gone);
    setEntries((current) => current.filter((entry) => entry.key !== gone.key));
  }, []);

  const dismissProblems = useCallback(() => setProblems([]), []);

  // A new conversation starts with no files.
  const clear = useCallback(() => {
    for (const entry of live.current.entries) release(entry);
    setEntries([]);
    setProblems([]);
  }, []);

  // Leaving the chat shouldn't leave uploads running for something nobody can see.
  useEffect(
    () => () => {
      for (const entry of live.current.entries) entry.controller.abort();
    },
    []
  );

  return {
    items: entries.map((entry) => entry.item),
    problems,
    addFiles,
    remove,
    dismissProblems,
    clear,
  };
};
