import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionOptions, type SuggestionProps } from "@tiptap/suggestion";
import type { SlashCommand } from "@/components/chatPanel/chatPanelTypes";

// TipTap owns the trigger detection, the query text and the range to delete;
// React owns what the menu looks like. This file is the seam: it reports menu
// state outward through `onState` and asks `onKey` whether the menu consumed a
// keypress, so no DOM or React lives in here.

export type SlashMenuState = {
  items: SlashCommand[];
  select: (command: SlashCommand) => void;
};

export type SlashOptions = {
  getCommands: () => ReadonlyArray<SlashCommand>;
  onState: (state: SlashMenuState | null) => void;
  /** Return true when the menu handled the key (arrows, Enter, Tab, Escape). */
  onKey: (event: KeyboardEvent) => boolean;
  runAction: (command: Extract<SlashCommand, { kind: "action" }>) => void;
};

const matches = (command: SlashCommand, query: string) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    command.label.toLowerCase().includes(q) ||
    command.id.toLowerCase().includes(q) ||
    (command.description?.toLowerCase().includes(q) ?? false)
  );
};

export const SlashCommands = Extension.create<SlashOptions>({
  name: "slashCommands",
  // Must outrank the Enter-to-send shortcut: with the menu open, Enter picks an
  // item rather than submitting a half-typed "/su".
  priority: 1000,

  addProseMirrorPlugins() {
    const options = this.options;
    const suggestion: SuggestionOptions<SlashCommand> = {
      editor: this.editor,
      pluginKey: new PluginKey("chatSlashCommands"),
      char: "/",
      // A slash mid-sentence ("and/or", a URL) is just text.
      startOfLine: true,
      allowSpaces: false,
      items: ({ query }) => options.getCommands().filter((c) => matches(c, query)),
      command: ({ editor, range, props }) => {
        const chain = editor.chain().focus().deleteRange(range);
        if (props.kind === "prompt") {
          chain.insertContent(props.prompt).run();
        } else {
          chain.run();
          options.runAction(props);
        }
      },
      render: () => {
        const publish = (props: SuggestionProps<SlashCommand>) =>
          options.onState({ items: props.items, select: props.command });
        return {
          onStart: publish,
          onUpdate: publish,
          onExit: () => options.onState(null),
          onKeyDown: ({ event }) => options.onKey(event),
        };
      },
    };
    return [Suggestion(suggestion)];
  },
});
