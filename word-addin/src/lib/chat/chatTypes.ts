//* The chat panel's data types. React-free: the panel's React-facing types (ChatDomain, the
// tool previews, the chip renderer) are in components/chatPanel/chatPanelTypes.ts.
//
// The panel runs the conversation in the add-in: it sends the messages through a
// ChatConnection, shows what comes back, runs the tools the model calls, and asks the user
// before it runs a tool that needs approval. The connection is the only part that knows the
// server. The Word connection keeps proposals and decisions in the pane.

/* #region Messages */

export type ChatTextPart = { type: "text"; content: string; localOnly?: boolean };
export type ChatThinkingPart = { type: "thinking"; content: string };

/**
 * A tool the model called, through its lifecycle:
 * "input-complete" (received, not yet run), "approval-requested" (waiting for the user),
 * "executing", then "complete" or "error". Partial reviews can return to approval or wait
 * in "unverified" until Word confirms a write. A rejected call is "complete" with
 * `approval.approved` false.
 */
export type ChatToolCallPart = {
  type: "tool-call";
  id: string;
  name: string;
  input: unknown;
  state:
    "input-complete" | "approval-requested" | "unverified" | "executing" | "complete" | "error";
  approval?: { id: string; approved?: boolean };
  /** What the tool returned, or `{ error }` when it failed. */
  output?: unknown;
};

export type ChatPart = ChatTextPart | ChatThinkingPart | ChatToolCallPart;

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  parts: ChatPart[];
};

/* #endregion */

/* #region Tools */

/** A JSON Schema object, as sent to the model for a tool's input. */
export type JsonSchema = Record<string, unknown>;

/** What the model is told about a tool. Sent with every request. */
export type ChatToolSpec = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /** The panel asks the user before it runs the tool. */
  needsApproval?: boolean;
};

export type ReviewAction = number | "check";
export type ChatToolContext = { toolCallId: string; action?: ReviewAction };

/** A tool the panel runs in the add-in when the model calls it. */
export type ChatTool = ChatToolSpec & {
  /** Gets the raw input the model sent; throws to report a bad input to the model. */
  execute: (input: unknown, context: ChatToolContext) => Promise<unknown>;
  /** A partial decision may leave more rows, or require read-only verification. */
  stateAfter?: (output: unknown) => "approval-requested" | "unverified" | "complete";
  /** Describe work already completed when the user declines the remaining operations. */
  rejectionOutput?: (context: ChatToolContext) => unknown;
};

/** A tool's definition without its implementation, so its input type can be shared. */
export type ChatToolDefinition<I> = ChatToolSpec & {
  /** Reads the model's raw input, or throws a message the model can act on. */
  parse: (input: unknown) => I;
  /** The tool, with this implementation. */
  client: <O>(
    execute: (input: I, context: ChatToolContext) => Promise<O>,
    rejectionOutput?: ChatTool["rejectionOutput"]
  ) => ChatTool;
};

export const defineTool = <I>(
  definition: ChatToolSpec & { parse: (input: unknown) => I }
): ChatToolDefinition<I> => ({
  ...definition,
  client: (execute, rejectionOutput) => ({
    rejectionOutput,
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    needsApproval: definition.needsApproval,
    execute: (input, context) => execute(definition.parse(input), context),
  }),
});

/** The spec of each tool, as a request carries it. */
export const toolSpecs = (tools: ReadonlyArray<ChatTool>): ChatToolSpec[] =>
  tools.map(({ name, description, inputSchema, needsApproval }) => ({
    name,
    description,
    inputSchema,
    ...(needsApproval ? { needsApproval } : {}),
  }));

/* #endregion */

/* #region The connection */

/** What a context item sends: an id the server loads, or a file's text the browser holds. */
export type ContextItemRef = {
  id: string;
  kind: string;
  /** What to call the document when its text is sent. */
  label?: string;
  /** The document's text, for items the server doesn't hold. */
  text?: string;
};

/** One request to the model: the whole conversation so far and what it is about. */
export type ChatRequest = {
  /** The domain's id: which server handler the request is for. */
  domainId: string;
  messages: ChatMessage[];
  settings: ChatSettings;
  /** `domain.toContext(value)`: what the model sees of the business object. */
  subject: unknown;
  /** The included, ready context items. */
  items: ContextItemRef[];
  tools: ChatToolSpec[];
};

/** What a connection streams back for one request. */
export type ChatEvent =
  | { type: "text"; delta: string; localOnly?: boolean }
  | { type: "thinking"; delta: string }
  | { type: "tool-call"; id: string; name: string; input: unknown }
  | { type: "error"; message: string };

/**
 * Sends one request and streams the reply. The panel calls it again with the tool results
 * when the reply called tools. A one-shot JSON endpoint yields its events in one go.
 */
export type ChatConnection = {
  /** Captured for each explicit send or regeneration, before any asynchronous preparation. */
  checkAccess?: () => void;
  /** Capture the validated turn. Only the initial send may consume the draft. */
  prepare?: () => { send: ChatConnection["send"]; regenerate: ChatConnection["send"] };
  clearDraft?: () => void;
  send: (
    request: ChatRequest,
    signal: AbortSignal,
    checkAccess?: () => void
  ) => AsyncIterable<ChatEvent>;
  /**
   * False for a one-shot endpoint. The Word connection keeps tool results local.
   */
  continuesAfterTools?: boolean;
};

/* #endregion */

/* #region Settings */

/** A model the composer's menu offers. */
export type ChatModelOption = {
  id: string;
  label: string;
  /** The menu groups models under this, e.g. a provider name. */
  group?: string;
};

export const CHAT_THINKING_LEVELS = ["off", "low", "medium", "high"] as const;
export type ChatThinking = (typeof CHAT_THINKING_LEVELS)[number];

/** What the composer's model chip controls; sent with every request. */
export type ChatSettings = { modelId: string; thinking?: ChatThinking };

/* #endregion */

/* #region The business object */

/** Result of asking the parent to adopt a proposed value. */
export type ApplyResult = { ok: true } | { ok: false; error: string };

/**
 * What a domain's tools get to work with. `get` always returns the latest value (tools
 * outlive renders, so a captured value would be stale by the time the user approves a
 * proposal); `apply` validates against the domain before the parent ever sees the change.
 */
export type ChatHost<T> = {
  get: () => T;
  apply: (next: T) => ApplyResult;
};

/* #endregion */

/* #region Commands */

export type SlashCommandContext = {
  /** Start a fresh conversation. */
  clear: () => void;
  /** Send text as if the user had typed and submitted it. */
  send: (text: string) => void;
  /** Stop the in-flight response. */
  stop: () => void;
};

// Two kinds: a "prompt" inserts text for the user to finish and send; an "action" runs
// immediately and leaves the composer empty.
export type SlashCommand =
  | {
      kind: "prompt";
      id: string;
      label: string;
      description?: string;
      group?: string;
      prompt: string;
    }
  | {
      kind: "action";
      id: string;
      label: string;
      description?: string;
      group?: string;
      run: (ctx: SlashCommandContext) => void;
    };

/* #endregion */

/* #region Context items and chips */

/**
 * Something the parent has put in front of the chat: a reference, an upload. The panel
 * shows it and reports clicks; it never holds the content. The parent fetches it to show
 * the user (onOpenItem), and the server fetches it by id to show the model.
 */
export type ContextItem = {
  /** Stable key that the parent and the server both understand. */
  id: string;
  /** A domain concept ("reference", "upload"), not a file type. */
  kind: string;
  label: string;
  /** Second line shown in the tooltip, e.g. a date. */
  detail?: string;
  mimeType?: string;
  /** Estimated size for the model, once measured. */
  tokens?: number;
  /**
   * The document's text, when the browser holds the document and the server does not.
   * It is sent with every message while the item is included. Leave it out for items the
   * server loads itself by id.
   */
  text?: string;
  /**
   * For files the user added: how many messages the conversation had at that moment, so
   * the file can be shown at that point in the thread.
   */
  position?: number;
  /** False when the parent has nothing to show for it, so it isn't offered as a link. */
  openable?: boolean;
  /** Who put it here: the parent, or the user adding a file through `attachments`. */
  source?: "parent" | "user";
  /**
   * False keeps a parent's item from being removed even when the panel has `onRemoveItem`;
   * it can still be left out. The user's own files can always be removed.
   */
  removable?: boolean;
  /** Absent means ready. Only ready items are sent with a message. */
  status?: "ready" | "processing" | "error";
  error?: string;
};

/**
 * Something the parent attaches to the next message, such as the text selected in Word.
 * It shows above the composer's text until it is sent or removed, and is sent as a
 * `<context>` tag in the message (composerChips.ts), so it stays with that message.
 */
export type ComposerChip = {
  id: string;
  /** Short; shown on the chip. */
  label: string;
  /** Tooltip. */
  detail?: string;
  /** "warning" when the chip went in but something about it is wrong. */
  tone?: "info" | "warning";
  /** Sent on the tag for the model, e.g. a paragraph number. Plain names only. */
  attributes?: Record<string, string>;
  /** Sent as the tag's text. */
  text: string;
};

/** A composer chip as it comes back out of a sent message (splitChips). */
export type SentChip = { label: string; attributes: Record<string, string>; text: string };

/**
 * One chip, wherever the panel shows one: a parent's item in the tray at the top of the
 * thread, a file the user added (in the thread, where it was added), a composer chip, or a
 * chip in a sent message. A handler that's absent means the chip can't do that there.
 */
export type ChatChipView = {
  /** Unique among the chips shown together. */
  key: string;
  place: "tray" | "thread" | "composer" | "message";
  label: string;
  /** Tooltip. */
  detail?: string;
  tone?: "info" | "warning";
  /** For an item; absent means ready. */
  status?: ContextItem["status"];
  tokens?: number;
  /** The item behind a tray or thread chip. */
  item?: ContextItem;
  /** The chip behind a composer or message chip. */
  chip?: ComposerChip | SentChip;
  /** Left out of the chat: listed, but not sent. */
  excluded?: boolean;
  onOpen?: () => void;
  /** Leaves the item out of the chat, or puts it back. */
  onToggle?: () => void;
  onRemove?: () => void;
};

/* #endregion */

/* #region The panel */

/**
 * The built-in parts of the panel that a parent can switch off. Everything is on unless
 * set to false. What the parent passes in (items, attachments, chips, notices) is switched
 * on by passing it.
 */
export type ChatFeatures = {
  /** The model and thinking-level menu in the composer, when the panel has models. */
  modelMenu?: boolean;
  /** The "/" menu and its button, the domain's commands included. */
  commands?: boolean;
  /** The built-in "/clear". */
  clearCommand?: boolean;
  /** The card at the top of the thread listing the parent's items. */
  contextTray?: boolean;
  /** The button on an item that leaves it out of the chat. */
  leaveOut?: boolean;
  /** The + menu's list of everything in the chat. */
  itemMenu?: boolean;
  /** Copy and Regenerate under a reply. */
  copy?: boolean;
  regenerate?: boolean;
};

/** Covers the whole panel and stops input while the parent prepares context. */
export type ChatBlock = {
  retry?: () => void;
  message: string;
  detail?: string;
  /** 0 to 100. Omit for an indeterminate wait. */
  progress?: number;
};

/* #endregion */
