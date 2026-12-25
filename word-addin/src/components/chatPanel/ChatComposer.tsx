import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorContent, useEditor } from "@tiptap/react";
import { ActionIcon, Box, Group, Loader, Menu, Paper, Stack, Text, Tooltip } from "@mantine/core";
import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import type {
  ChatChipView,
  ChatModelOption,
  ChatSettings,
  ComposerEnhance,
  ContextItem,
  RenderChip,
  SlashCommand,
  SlashCommandContext,
} from "@/components/chatPanel/chatPanelTypes";
import { ComposerChips } from "@/components/chatPanel/ComposerChips";
import { iconFor } from "@/components/chatPanel/contextItemDisplay";
import { ComposerModelMenu } from "@/components/chatPanel/ComposerModelMenu";
import { SlashMenu } from "@/components/chatPanel/SlashMenu";
import { SlashCommands, type SlashMenuState } from "@/components/chatPanel/slashCommands";

type Props = {
  onSend: (text: string, onSent: () => void) => void;
  /** Omit when the owner cannot cancel; the button then shows as disabled send. */
  onStop?: () => void;
  isLoading: boolean;
  commands: ReadonlyArray<SlashCommand>;
  commandContext: SlashCommandContext;
  placeholder?: string;
  /** Omit both to hide the model chip (the owner picks the model server-side). */
  /** The models the menu offers; the menu shows when `settings` is set too. */
  models?: ReadonlyArray<ChatModelOption>;
  settings?: ChatSettings;
  onSettingsChange?: (next: ChatSettings) => void;
  /** Files from the + picker or pasted into the box. Omit when this chat takes no files. */
  onAddFiles?: (files: File[]) => void;
  /** What the + picker offers, as MIME types, prefixes like "image/*", or extensions. */
  accept?: ReadonlyArray<string>;
  /** Everything in the chat, listed in the + menu so it can be opened from there. */
  items?: ReadonlyArray<ContextItem>;
  /** Ids the user has left out of this chat; the menu marks them. */
  excluded?: ReadonlySet<string>;
  /** The user chose a file from the + menu. The parent decides what to show. */
  onOpenItem?: (item: ContextItem) => void;
  /** Attached to the next message; shown above the text (composerChipView). */
  chips?: ReadonlyArray<ChatChipView>;
  renderChip?: RenderChip;
  /** Shown inside the box, above the chips and the text. */
  header?: ReactNode;
  /** Shows the enhance button, which replaces the text with what `enhance.run` returns. */
  enhance?: ComposerEnhance;
};

// Text as the editor's paragraphs, one per line, so a multi-line prompt keeps its breaks.
const plainTextDoc = (text: string) => ({
  type: "doc",
  content: text.split("\n").map((line) => ({
    type: "paragraph",
    ...(line ? { content: [{ type: "text", text: line }] } : {}),
  })),
});

// Plain-text chat input on TipTap. The schema is cut down to paragraphs and soft
// breaks on purpose: the model gets text, so formatting marks and blocks would
// only be lost on send, and pasting rich content must flatten rather than
// smuggle in structure the message cannot carry.
const PLAIN_TEXT = {
  // The browser's default paragraph margin made an empty one-line field ~55px tall.
  paragraph: { HTMLAttributes: { style: "margin:0" } },
  blockquote: false,
  bold: false,
  bulletList: false,
  code: false,
  codeBlock: false,
  heading: false,
  horizontalRule: false,
  italic: false,
  link: false,
  listItem: false,
  listKeymap: false,
  orderedList: false,
  strike: false,
  underline: false,
} as const;

export const ChatComposer: React.FC<Props> = ({
  onSend,
  onStop,
  isLoading,
  commands,
  commandContext,
  placeholder,
  models,
  settings,
  onSettingsChange,
  onAddFiles,
  accept,
  items,
  excluded,
  onOpenItem,
  chips,
  renderChip,
  header,
  enhance,
}) => {
  const [empty, setEmpty] = useState(true);
  const [enhancing, setEnhancing] = useState(false);
  const [menu, setMenu] = useState<SlashMenuState | null>(null);
  const [selected, setSelected] = useState(0);
  const [focused, setFocused] = useState(false);

  // The editor is built once; everything it calls back into goes through this
  // ref so props can change freely without tearing the editor down (which would
  // lose the draft and the cursor).
  const live = useRef({ onSend, isLoading, commands, commandContext, menu, selected, onAddFiles });
  live.current = { onSend, isLoading, commands, commandContext, menu, selected, onAddFiles };
  // The file input lives outside the + menu on purpose. The menu unmounts when it
  // closes, and an input that is gone by the time the file dialog returns never
  // reports what was chosen.
  const fileInput = useRef<HTMLInputElement>(null);

  const submitRef = useRef<() => boolean>(() => false);

  const extensions = useMemo(
    () => [
      StarterKit.configure(PLAIN_TEXT),
      SlashCommands.configure({
        getCommands: () => live.current.commands,
        onState: (state) => {
          setMenu(state);
          setSelected(0);
        },
        runAction: (command) => command.run(live.current.commandContext),
        onKey: (event) => {
          const { menu, selected } = live.current;
          if (!menu) return false;
          const count = menu.items.length;
          if (event.key === "ArrowDown") {
            setSelected(count ? (selected + 1) % count : 0);
            return true;
          }
          if (event.key === "ArrowUp") {
            setSelected(count ? (selected - 1 + count) % count : 0);
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            const item = menu.items[selected];
            if (!item) return false;
            menu.select(item);
            return true;
          }
          // Escape is left to the suggestion plugin, which closes the menu itself.
          return false;
        },
      }),
      Extension.create({
        name: "submitOnEnter",
        addKeyboardShortcuts() {
          return {
            // Shift-Enter keeps its StarterKit meaning: a soft line break.
            Enter: () => {
              // Enter that confirms an IME candidate must not send the message.
              if (this.editor.view.composing) return false;
              return submitRef.current();
            },
          };
        },
      }),
    ],
    []
  );

  const editor = useEditor({
    extensions,
    // Build the DOM after mount, not during render.
    immediatelyRender: false,
    autofocus: "end",
    editorProps: {
      // Files on the clipboard (a screenshot, a copied file) are added to the chat
      // instead of pasted as nothing. Pasted text still goes into the box.
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        const add = live.current.onAddFiles;
        if (files.length === 0 || !add) return false;
        add(files);
        return true;
      },
      attributes: {
        role: "textbox",
        "aria-label": "Message",
        // taskpane.css drops the browser's paragraph margins inside it.
        class: "lq-composer-editor",
        "aria-multiline": "true",
        style:
          "white-space:pre-wrap; overflow-wrap:anywhere; font-size:var(--mantine-font-size-lg); line-height:1.5;",
      },
    },
    onUpdate: ({ editor }) => setEmpty(editor.isEmpty),
  });

  const submit = useCallback(() => {
    if (!editor || live.current.isLoading) return false;
    const text = editor.getText({ blockSeparator: "\n" }).trim();
    if (!text) return false;
    const draft = editor.state.doc;
    live.current.onSend(text, () => {
      // Leave any edits made while the document was being read in the composer.
      if (editor.isDestroyed || editor.state.doc !== draft) return;
      editor.commands.clearContent(true);
      setEmpty(true);
    });
    return true;
  }, [editor]);
  submitRef.current = submit;

  const runEnhance = useCallback(async () => {
    if (!editor || !enhance) return;
    const text = editor.getText({ blockSeparator: "\n" }).trim();
    if (!text) return;
    const draft = editor.state.doc;
    setEnhancing(true);
    try {
      const enhanced = await enhance.run(text, settings ?? { modelId: "" });
      if (enhanced !== null && !editor.isDestroyed && editor.state.doc === draft) {
        editor.chain().setContent(plainTextDoc(enhanced)).focus("end").run();
        setEmpty(editor.isEmpty);
      }
    } finally {
      setEnhancing(false);
    }
  }, [editor, enhance, settings]);

  // Selecting a prompt command inserts text; keep the cursor ready to continue.
  useEffect(() => {
    if (!menu) setSelected(0);
  }, [menu]);

  const canSend = !empty && !isLoading && !enhancing;
  // A chat with no commands has no "/" menu at all: typing a slash is just text,
  // and an empty "No matching commands" popup would only get in the way.
  const hasCommands = commands.length > 0;
  const hint = placeholder ?? (hasCommands ? "Message...  (type / for commands)" : "Message...");

  // The "/" button is the discoverable twin of typing "/": it puts a slash at the
  // start of a line, which is where the suggestion plugin listens.
  const openCommands = () => {
    if (!editor) return;
    const chain = editor.chain().focus("end");
    if (!editor.isEmpty) chain.splitBlock();
    chain.insertContent("/").run();
  };

  const highlight = "var(--mantine-primary-color-filled)";

  return (
    <Box pos="relative" maw={768} mx="auto" w="100%" px={6} pb={6}>
      <Box pos="relative">
        {hasCommands && menu && (
          <SlashMenu
            items={menu.items}
            selected={selected}
            onSelect={menu.select}
            onHover={setSelected}
          />
        )}
        <Paper
          withBorder
          radius="xl"
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            // Moving between the editor and the toolbar buttons is still "focused".
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}
          style={{
            borderColor: focused ? highlight : undefined,
            boxShadow: focused ? `0 0 0 1px ${highlight}` : "var(--mantine-shadow-xs)",
            transition: "border-color 120ms, box-shadow 120ms",
          }}
        >
          {header}
          {chips && <ComposerChips chips={chips} renderChip={renderChip} />}
          <Box
            px={8}
            pt={6}
            pb={4}
            onClick={() => editor?.commands.focus()}
            pos="relative"
            style={{ cursor: "text" }}
          >
            {/* Outside the scroll box and one line at most: a hint that wrapped in a narrow
                pane was taller than the empty editor and gave the box a scrollbar. */}
            {empty && (
              <Text
                size="lg"
                lh={1.5}
                c="dimmed"
                pos="absolute"
                top={6}
                left={8}
                right={8}
                truncate
                style={{ pointerEvents: "none" }}
              >
                {hint}
              </Text>
            )}
            {/* The bare TipTap editor: Mantine's RichTextEditor.Content pads the ProseMirror
                element and its paragraphs, which the composer can't afford in a task pane. */}
            <Box mah={200} style={{ overflowY: "auto" }}>
              <EditorContent editor={editor} />
            </Box>
          </Box>

          <Group
            justify="space-between"
            gap={4}
            wrap="nowrap"
            px={4}
            py={3}
            style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
          >
            <Group gap={4} wrap="nowrap" style={{ flex: "1 1 0", minWidth: 0 }}>
              {onAddFiles || items?.length ? (
                <Menu position="top-start" withinPortal width={280}>
                  <Menu.Target>
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color="gray"
                      aria-label="Add files"
                      title="Add or open files"
                    >
                      <Icon.Plus size={14} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    {onAddFiles && (
                      <Menu.Item
                        leftSection={<Icon.CloudUpload size={14} />}
                        onClick={() => fileInput.current?.click()}
                      >
                        Upload from computer
                      </Menu.Item>
                    )}
                    {onAddFiles && !!items?.length && <Menu.Divider />}
                    {!!items?.length && <Menu.Label>In this chat</Menu.Label>}
                    {items?.map((item) => {
                      const FileIcon = iconFor(item);
                      const note = excluded?.has(item.id)
                        ? "left out"
                        : item.status === "processing"
                          ? "uploading"
                          : item.status === "error"
                            ? "failed"
                            : undefined;
                      return (
                        <Menu.Item
                          key={item.id}
                          leftSection={<FileIcon size={14} />}
                          rightSection={
                            note && (
                              <Text size="xs" c="dimmed">
                                {note}
                              </Text>
                            )
                          }
                          disabled={!onOpenItem || item.openable === false}
                          onClick={() => onOpenItem?.(item)}
                        >
                          <Text size="sm" truncate>
                            {item.label}
                          </Text>
                        </Menu.Item>
                      );
                    })}
                  </Menu.Dropdown>
                </Menu>
              ) : null}
              {onAddFiles && (
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  multiple
                  accept={accept?.join(",")}
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? []);
                    if (files.length > 0) onAddFiles(files);
                    // Cleared so choosing the same file again still counts as a change.
                    event.currentTarget.value = "";
                  }}
                />
              )}
              {hasCommands && (
                <Tooltip label="Commands and skills  (type /)" withArrow>
                  <ActionIcon
                    size={32}
                    variant="subtle"
                    color="gray"
                    aria-label="Commands and skills"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={openCommands}
                  >
                    <Text span fw={600} lh={1}>
                      /
                    </Text>
                  </ActionIcon>
                </Tooltip>
              )}
              {enhance && (
                <Tooltip
                  withArrow
                  multiline
                  maw={260}
                  label={
                    <Stack gap={2}>
                      <Text size="xs" fw={600}>
                        Enhance the prompt
                      </Text>
                      {enhance.hint && <Text size="xs">{enhance.hint}</Text>}
                    </Stack>
                  }
                >
                  {/* data-disabled, not disabled: a disabled button swallows the hover the
                      tooltip needs. */}
                  <ActionIcon
                    size={32}
                    variant="subtle"
                    color="gray"
                    aria-label="Enhance the prompt"
                    data-disabled={empty || isLoading || enhancing || undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      if (!empty && !isLoading && !enhancing) void runEnhance();
                    }}
                  >
                    {enhancing ? <Loader size={12} /> : <Icon.Sparkles size={14} />}
                  </ActionIcon>
                </Tooltip>
              )}
              {models && settings && onSettingsChange && (
                <ComposerModelMenu
                  models={models}
                  settings={settings}
                  onChange={onSettingsChange}
                />
              )}
            </Group>

            {isLoading && onStop ? (
              <Tooltip label="Stop" withArrow>
                <ActionIcon aria-label="Stop" size={36} variant="default" onClick={onStop}>
                  <Icon.Stop size={12} />
                </ActionIcon>
              </Tooltip>
            ) : (
              <Tooltip label="Send  (Enter)" withArrow>
                <ActionIcon
                  aria-label="Send"
                  size={36}
                  variant="filled"
                  disabled={!canSend}
                  onClick={submit}
                >
                  <Icon.Send size={14} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Paper>
      </Box>
    </Box>
  );
};
