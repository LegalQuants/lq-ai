import type { ContextItemRef } from "@/lib/chat/chatTypes";
import type { ContextItem } from "@/lib/chat/chatTypes";

/**
 * What goes to the server with a message: the items still in the chat that are
 * ready. An item still processing or in error stays listed but isn't sent. An item
 * the browser holds carries its label and text, because the server has nothing to
 * load it from; any other is an id and a kind.
 */
export const toContextRefs = (
  items: ReadonlyArray<ContextItem>,
  excluded: ReadonlySet<string>
): ContextItemRef[] =>
  items
    .filter((item) => !excluded.has(item.id) && (item.status ?? "ready") === "ready")
    .map(({ id, kind, label, text }) => ({
      id,
      kind,
      ...(text === undefined ? {} : { label, text }),
    }));
