import type { ReactNode } from "react";
import type {
  ApplyResult,
  ChatChipView,
  ChatHost,
  ChatToolCallPart,
  ComposerChip,
  ChatMessage,
  ReviewAction,
  ChatSettings,
  ChatTool,
  SlashCommand,
} from "@/lib/chat/chatTypes";

//* The contract between ChatPanel<T> and whatever business object it is chatting about.
// ChatPanel knows nothing about T beyond this: it never reads or writes the object itself,
// it only hands the domain a `host` and renders what comes back. The React-free types are
// in lib/chat/chatTypes.ts.

export type Approve = (id: string, approved: boolean, action?: ReviewAction) => void;
export type BeforeSend = (context: {
  messageCount: number;
  message: ChatMessage;
}) => Promise<ReadonlyArray<ComposerChip>>;

export type ToolPreviewProps<T> = {
  toolName: string;
  /** The same id the tool's execute gets as `context.toolCallId`, so a preview can hand it choices. */
  toolCallId: string;
  /** True while the card shows Apply and Reject; the preview can offer choices until then. */
  awaitingApproval: boolean;
  onApplyOne?: (index: number) => void;
  output?: unknown;
  complete: boolean;
  input: unknown;
  value: T;
};

export type ChatDomain<T> = {
  /** Which server handler the requests are for; passed to the connection. */
  id: string;
  onSubmit?: (message: ChatMessage) => void;
  /** Release local resources for a discarded answer, or the whole conversation. */
  discard?: (removed: ChatMessage[], clear: boolean) => void;
  /** Snapshot the proposal when received, before a subsequent document read. */
  onProposal?: (call: ChatToolCallPart) => void;
  /**
   * Gate for every value a tool proposes. Invalid proposals never reach the parent.
   * Omit it to accept every proposal.
   */
  validate?: (next: T) => ApplyResult;
  /** Client tools. Proposal tools should set needsApproval so the user is the gate. */
  createTools: (host: ChatHost<T>) => ReadonlyArray<ChatTool>;
  /**
   * What the server sees of the object each turn. Return a reference (an id) rather than
   * the whole thing once T is large: it goes with every request, tool continuations too.
   */
  toContext: (value: T) => unknown;
  /** Per-tool body shown inside an approval card, e.g. a before/after diff. */
  previews?: Record<string, (props: ToolPreviewProps<T>) => ReactNode>;
  commands?: ReadonlyArray<SlashCommand>;
  /** Starter prompts shown on the empty thread. */
  suggestions?: ReadonlyArray<string>;
  welcome?: { title: string; subtitle?: string };
};

/**
 * The composer's enhance button: `run` gets what the user typed and the chat's settings and
 * returns the text to put in its place, or null to leave it (after telling the user why).
 */
export type ComposerEnhance = {
  run: (text: string, settings: ChatSettings) => Promise<string | null>;
  /** A second line for the button's tooltip, such as which model it uses. */
  hint?: string;
};

/** Draws one chip. Return `renderDefaultChip(view)` for the ones to leave as they are. */
export type RenderChip = (view: ChatChipView) => ReactNode;

export * from "@/lib/chat/chatTypes";
