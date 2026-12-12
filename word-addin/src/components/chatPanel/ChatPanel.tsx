import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import type {
  ChatBlock,
  ChatDomain,
  ChatFeatures,
  ChatMessage,
  ChatSettings,
  ChatConnection,
  ChatModelOption,
  ComposerChip,
  ComposerEnhance,
  ContextItem,
  RenderChip,
  SlashCommand,
} from "@/components/chatPanel/chatPanelTypes";
import { type AttachmentPolicy, describePolicy } from "@/lib/chat/attachments";
import { AddedFiles } from "@/components/chatPanel/AddedFiles";
import { AttachmentProblems } from "@/components/chatPanel/AttachmentProblems";
import { BlockingFrame } from "@/components/chatPanel/BlockingFrame";
import { renderDefaultChip } from "@/components/chatPanel/ChatChip";
import { canRemoveItem, composerChipView, itemChipView } from "@/lib/chat/chatChips";
import { ContextTray } from "@/components/chatPanel/ContextTray";
import { toContextRefs } from "@/lib/chat/contextRefs";
import { FileDropArea } from "@/components/chatPanel/FileDropArea";
import { ChatComposer } from "@/components/chatPanel/ChatComposer";
import { withChips } from "@/lib/chat/composerChips";
import { ChatThread } from "@/components/chatPanel/ChatThread";
import { useAttachments } from "@/components/chatPanel/useAttachments";
import { useChatSession } from "@/components/chatPanel/useChatSession";

/** Files the parent keeps itself; see `addFiles`. */
export type ParentFiles = {
  add: (files: File[]) => void;
  /** What the + picker offers, as for AttachmentPolicy. */
  accept?: ReadonlyArray<string>;
  /** The limits, shown while a file is dragged over the chat. */
  hint?: string;
};

export type ChatPanelNotice = { key: string; afterMessages: number; node: ReactNode };

export type ChatPanelProps<T> = {
  /* #region The conversation */

  domain: ChatDomain<T>;
  /** The business object being discussed. The panel never mutates it directly. */
  value: T;
  /** Called with a schema-validated T after the user approves a proposal. */
  onChange: (next: T) => void;
  /**
   * Sends each request and streams the reply. The panel knows no server: the parent
   * supplies the connection for whichever endpoint the chat talks to.
   */
  connection: ChatConnection;
  /** The models the composer's menu offers. Without them the menu is hidden. */
  models?: ReadonlyArray<ChatModelOption>;
  /**
   * Starting model and thinking level; the user changes them from the composer. Without a
   * thinking level the menu offers none. The model defaults to the first of `models`.
   */
  defaultSettings?: Partial<ChatSettings>;
  /** A conversation to start from. */
  initialMessages?: ChatMessage[];

  /* #endregion */

  /* #region Context items and files */

  /**
   * Documents the parent has put in front of the chat. All of them are in by
   * default; the user can leave one out. Only ready ones are sent, and only as
   * ids, unless the item carries its own text: then the server has nothing to load.
   */
  items?: ReadonlyArray<ContextItem>;
  /** The user clicked an item. The parent decides what to show and where. */
  onOpenItem?: (item: ContextItem) => void;
  /**
   * The user removed one of the parent's items. When set, each of them gets a remove
   * button, except those marked `removable: false`. The parent takes it out of `items`.
   * The user's own files are removed by the panel and reported to `attachments.remove`.
   */
  onRemoveItem?: (item: ContextItem) => void;
  /**
   * Lets the user add files that the panel keeps: by dropping them on the panel, with the
   * + button, or by pasting. Each is uploaded through `attachments.upload` and shown in
   * the thread where it was added. Omit it and the chat takes no files.
   */
  attachments?: AttachmentPolicy;
  /**
   * Lets the user add files that the parent keeps, the same three ways. They go to
   * `addFiles.add`, and the parent shows them as its own `items`. Use it rather than
   * `attachments` when the files must outlive the panel or can be added before it opens.
   * `attachments` wins when both are set.
   */
  addFiles?: ParentFiles;

  /* #endregion */

  /* #region The composer */

  placeholder?: string;
  /** More "/" commands, after the domain's: ones that change, such as the skills on offer. */
  commands?: ReadonlyArray<SlashCommand>;
  /** Shown inside the composer, above the text: a row of the skills in use, for one. */
  composerHeader?: ReactNode;
  /** Shows an enhance button in the composer that rewrites what the user typed. */
  enhance?: ComposerEnhance;
  /**
   * Attached to the next message the user sends, such as their selection in Word. The
   * parent owns them: each is shown above the composer's text, and `onRemoveComposerChip`
   * is called when the user removes one and for each one a sent message carried. Without
   * `onRemoveComposerChip` the chips can't be removed and stay after a message is sent.
   */
  composerChips?: ReadonlyArray<ComposerChip>;
  onRemoveComposerChip?: (id: string) => void;
  /**
   * Runs as the user sends a message, before it goes. The chips it returns go in the
   * message ahead of the composer's, as if the user had attached them: the add-in chat
   * uses it to read the document and send what changed. `messageCount` is how many
   * messages the conversation had, so 0 means it starts with this one. If it fails, the
   * message goes without them.
   */
  beforeSend?: (context: { messageCount: number }) => Promise<ReadonlyArray<ComposerChip>>;

  /* #endregion */

  /* #region What the panel shows */

  /** While set, the whole panel is covered and inert, with this message. */
  blocked?: ChatBlock | null;
  /**
   * Cards the parent puts in the thread, such as a generated document to download.
   * `afterMessages` is how many messages come before it; 0 puts it at the top.
   */
  notices?: ReadonlyArray<ChatPanelNotice>;
  /** Built-in parts to switch off. All are on by default. */
  features?: ChatFeatures;
  /**
   * Draws every chip: the tray's items, the user's files, the composer's chips and the
   * chips in sent messages. Return `renderDefaultChip(view)` for the ones to leave as they
   * are. Keep it stable (a module function or a useCallback), or every chip redraws.
   */
  renderChip?: RenderChip;

  /* #endregion */
};

const ALL_FEATURES: Required<ChatFeatures> = {
  modelMenu: true,
  commands: true,
  clearCommand: true,
  contextTray: true,
  leaveOut: true,
  itemMenu: true,
  copy: true,
  regenerate: true,
};

const clearCommand: SlashCommand = {
  kind: "action",
  id: "clear",
  label: "clear",
  description: "Start a new conversation",
  group: "Chat",
  run: ({ clear }) => clear(),
};

//* Generic over the business object. It owns the conversation UI - thread, composer,
// slash menu, approval cards, chips - and nothing about T: the domain says how T is
// described to the model (toContext) and which tools may propose changes to it
// (createTools); the parent decides whether to accept them (onChange). Everything else is
// switched on by passing it: items, files, chips and notices by their props, and the
// built-ins by `features`. It makes no requests of its own: the parent's `connection` does.
export const ChatPanel = <T,>({
  domain,
  value,
  onChange,
  connection,
  models,
  defaultSettings,
  initialMessages,
  items,
  onOpenItem,
  onRemoveItem,
  attachments,
  addFiles: parentFiles,
  placeholder,
  commands: parentCommands,
  composerHeader,
  enhance,
  composerChips,
  onRemoveComposerChip,
  beforeSend,
  blocked,
  notices,
  features: featureFlags,
  renderChip = renderDefaultChip,
}: ChatPanelProps<T>) => {
  const features = { ...ALL_FEATURES, ...featureFlags };
  const [chosenSettings, setSettings] = useState<ChatSettings>({
    modelId: defaultSettings?.modelId ?? models?.[0]?.id ?? "",
    ...(defaultSettings?.thinking ? { thinking: defaultSettings.thinking } : {}),
  });
  // Worked out on each render: the models can arrive after the panel mounts, or shrink later.
  // A model that isn't offered gives way to the default, then to the first offered.
  const settings = useMemo(() => {
    if (!models?.length || models.some((model) => model.id === chosenSettings.modelId))
      return chosenSettings;
    const preferred = models.find((model) => model.id === defaultSettings?.modelId);
    return { ...chosenSettings, modelId: (preferred ?? models[0]).id };
  }, [models, chosenSettings, defaultSettings?.modelId]);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const toggleItem = useCallback(
    (id: string) =>
      setExcluded((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    []
  );

  // The parent's items first, then the files the user has added.
  const attached = useAttachments(attachments);
  const allItems = useMemo(() => [...(items ?? []), ...attached.items], [items, attached.items]);

  // A file is shown in the thread at the point it was added, so it has to know how
  // many messages there were then. The session is created below, after this, so the
  // count is read through a ref.
  const messageCount = useRef(0);
  const parentAdd = parentFiles?.add;
  const { addFiles: addAttached } = attached;
  const addFiles = useCallback(
    (files: File[]) => {
      if (attachments) addAttached(files, messageCount.current);
      else parentAdd?.(files);
    },
    [attachments, addAttached, parentAdd]
  );
  const takesFiles = !!attachments || !!parentAdd;
  const accept = attachments?.accept ?? parentFiles?.accept;
  const dropHint = attachments ? describePolicy(attachments) : parentFiles?.hint;

  const { remove: removeAttached } = attached;
  const removeItem = useCallback(
    (item: ContextItem) => {
      if (item.source === "user") removeAttached(item.id);
      else onRemoveItem?.(item);
      // A removed id must not stay excluded, or an item that comes back under it is hidden.
      setExcluded((current) => {
        if (!current.has(item.id)) return current;
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    },
    [removeAttached, onRemoveItem]
  );

  const itemRefs = useMemo(() => toContextRefs(allItems, excluded), [allItems, excluded]);

  const session = useChatSession({
    domain,
    value,
    onChange,
    settings,
    connection,
    items: itemRefs,
    initialMessages,
  });

  // Typed messages, suggestions and prompt commands all carry the chips, then let them go.
  const { send: sendText } = session;
  const send = useCallback(
    (text: string) => {
      const chips = composerChips ?? [];
      for (const chip of chips) onRemoveComposerChip?.(chip.id);
      if (!beforeSend) {
        sendText(withChips(text, chips));
        return;
      }
      const context = { messageCount: messageCount.current };
      void beforeSend(context)
        .catch(() => [])
        .then((added) => sendText(withChips(text, [...added, ...chips])));
    },
    [sendText, composerChips, onRemoveComposerChip, beforeSend]
  );

  const commands = useMemo(
    () =>
      features.commands
        ? [
            ...(features.clearCommand ? [clearCommand] : []),
            ...(domain.commands ?? []),
            ...(parentCommands ?? []),
          ]
        : [],
    [features.commands, features.clearCommand, domain.commands, parentCommands]
  );

  messageCount.current = session.messages.length;

  // A new conversation starts with no files and nothing left out.
  const { clear: clearMessages } = session;
  const { clear: clearFiles } = attached;
  const clear = useCallback(() => {
    clearMessages();
    clearFiles();
    setExcluded(new Set());
  }, [clearMessages, clearFiles]);

  const commandContext = useMemo(
    () => ({ clear, send, stop: session.stop }),
    [clear, send, session.stop]
  );

  /* #region Chips */

  const handlers = useMemo(
    () => ({
      excluded,
      onToggle: features.leaveOut ? toggleItem : undefined,
      onOpen: onOpenItem,
    }),
    [excluded, features.leaveOut, toggleItem, onOpenItem]
  );
  const chipFor = useCallback(
    (item: ContextItem, place: "tray" | "thread") =>
      itemChipView(item, place, {
        ...handlers,
        onRemove: canRemoveItem(item, !!onRemoveItem) ? removeItem : undefined,
      }),
    [handlers, onRemoveItem, removeItem]
  );

  const trayChips = useMemo(
    () => (features.contextTray ? (items ?? []).map((item) => chipFor(item, "tray")) : []),
    [features.contextTray, items, chipFor]
  );

  const composerChipViews = useMemo(
    () => (composerChips ?? []).map((chip) => composerChipView(chip, onRemoveComposerChip)),
    [composerChips, onRemoveComposerChip]
  );

  // The parent's notices, then the user's files grouped by where in the conversation they
  // were added.
  const inserts = useMemo(() => {
    const groups = new Map<number, ContextItem[]>();
    for (const item of attached.items) {
      const position = item.position ?? 0;
      groups.set(position, [...(groups.get(position) ?? []), item]);
    }
    const files = [...groups].map(([position, group]) => ({
      key: `files-${position}`,
      afterMessages: position,
      node: (
        <AddedFiles chips={group.map((item) => chipFor(item, "thread"))} renderChip={renderChip} />
      ),
    }));
    return [...(notices ?? []), ...files];
  }, [attached.items, chipFor, renderChip, notices]);

  /* #endregion */

  return (
    <BlockingFrame block={blocked}>
      <FileDropArea enabled={takesFiles && !blocked} onFiles={addFiles} hint={dropHint}>
        <ChatThread
          welcome={domain.welcome}
          suggestions={domain.suggestions}
          previews={domain.previews}
          value={value}
          messages={session.messages}
          isLoading={session.isLoading}
          error={session.error}
          onReload={features.regenerate ? session.reload : undefined}
          onApprove={session.approve}
          onSuggestion={send}
          header={
            trayChips.length ? <ContextTray chips={trayChips} renderChip={renderChip} /> : undefined
          }
          inserts={inserts}
          renderChip={renderChip}
          canCopy={features.copy}
        />
        <AttachmentProblems problems={attached.problems} onDismiss={attached.dismissProblems} />
        <ChatComposer
          onSend={send}
          onStop={session.stop}
          isLoading={session.isLoading}
          commands={commands}
          commandContext={commandContext}
          placeholder={placeholder}
          models={models}
          settings={features.modelMenu && models?.length ? settings : undefined}
          onSettingsChange={features.modelMenu ? setSettings : undefined}
          onAddFiles={takesFiles ? addFiles : undefined}
          accept={accept}
          items={features.itemMenu ? allItems : undefined}
          excluded={excluded}
          onOpenItem={onOpenItem}
          chips={composerChipViews}
          renderChip={renderChip}
          header={composerHeader}
          enhance={enhance}
        />
      </FileDropArea>
    </BlockingFrame>
  );
};
