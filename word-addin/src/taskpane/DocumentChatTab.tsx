import { useCallback, useMemo } from "react";
import { useAuth } from "@/auth/AuthContext";
import { getSession } from "@/taskpane/auth";
import type React from "react";
import { useAtomValue } from "jotai";
import type { ChatDomain, ComposerEnhance } from "@/components/chatPanel/chatPanelTypes";
import { actions } from "@/actions";
import { AddinChatPanel } from "@/features/addinChat/AddinChatPanel";
import { SkillsRow } from "@/features/skills/SkillsRow";
import { useSkillCommands } from "@/features/skills/useSkillCommands";
import { defaultSelection, groupModels, toChatModelOptions } from "@/lib/models";
import { documentEditsConnection } from "@/services/documentEditsConnection";
import { enhancePromptClient } from "@/services/enhancePromptClient";
import { modelsAtom, selectedSkillsAtom, sessionRevision, store } from "@/store";

//* The Chat tab: AddinChatPanel<null>. There is no business object, so the document is all
// the chat is about. Each message reads the open document and sends it whole, and each edit
// the model proposes is shown for approval and written as a tracked change. Requests go
// through document-edits (services/documentEditsConnection.ts). Skills are added from the "/"
// menu into the row above the text (features/skills), and go with every message.

/** The alias the backend's enhance-prompt endpoint uses unless given a model. */
const ENHANCE_ALIAS = "fast";

const DOCUMENT_DOMAIN_ID = "word-document";

const documentChatDomain: ChatDomain<null> = {
  id: DOCUMENT_DOMAIN_ID,
  toContext: () => null,
  createTools: () => [],
  welcome: {
    title: "Chat about this document",
    subtitle:
      "Ask a question or type / to add a skill. Apply edits as tracked changes, then review them in Word.",
  },
};

export const DocumentChatTab: React.FC<{ verifiedRevision: number; verifiedUntil: number }> = ({
  verifiedRevision,
  verifiedUntil,
}) => {
  // The pane mounted after a protected lookup for this login. A sibling pane
  // can change storage before this pane gets its storage event and unmounts.
  const { session, captureInitialSelection } = useAuth();
  const login = session?.loginId;
  const user = session?.user.id;
  const isCurrentLogin = useCallback(() => {
    const current = getSession();
    return (
      verifiedRevision === sessionRevision() &&
      !!current &&
      Date.now() < Math.min(verifiedUntil, current.expires_at) &&
      current.loginId === login &&
      current.user.id === user
    );
  }, [login, user, verifiedRevision, verifiedUntil]);
  // The closure keeps this pane's protected deadline even if a sibling rotates
  // credentials or a later protected check opens a new access window.
  const connection = useMemo(
    () => ({
      ...documentEditsConnection,
      checkAccess: () => {
        if (!isCurrentLogin())
          throw new Error("Document access expired. Verify access and send again.");
      },
    }),
    [isCurrentLogin]
  );
  const catalog = useAtomValue(modelsAtom);
  const { models, defaultModelId } = useMemo(() => {
    const grouped = groupModels(catalog);
    return {
      models: toChatModelOptions(grouped),
      defaultModelId: defaultSelection(grouped)?.id,
    };
  }, [catalog]);
  const defaultSettings = useMemo(() => ({ modelId: defaultModelId }), [defaultModelId]);
  const skillCommands = useSkillCommands();

  // Enhance runs on the `fast` alias; without one it falls back to the chat's own model.
  const hasFast = catalog.data.some((entry) => entry.id === ENHANCE_ALIAS);
  const enhance = useMemo(
    (): ComposerEnhance => ({
      hint: hasFast
        ? "Rewrites what you typed into a fuller prompt, on the `fast` model."
        : "No `fast` model is defined, so it runs on the model selected for this chat.",
      run: async (text, settings) => {
        if (!isCurrentLogin()) return null;
        try {
          const result = await enhancePromptClient.enhance(text, {
            ...(hasFast || !settings.modelId ? {} : { model: settings.modelId }),
            skills: store
              .get(selectedSkillsAtom)
              .map(({ name, description }) => ({ name, description })),
          });
          if (!isCurrentLogin()) return null;
          if (result.applied) return result.prompt;
          actions.showNotification(`Prompt left as it is: ${result.reason}`);
          return null;
        } catch (error) {
          if (isCurrentLogin())
            actions.showErrorNotification("Could not enhance the prompt", String(error));
          return null;
        }
      },
    }),
    [hasFast, isCurrentLogin]
  );

  return (
    <AddinChatPanel
      documentDomainId={DOCUMENT_DOMAIN_ID}
      selectionChip={captureInitialSelection ? true : "changes-only"}
      isCurrentLogin={isCurrentLogin}
      domain={documentChatDomain}
      value={null}
      onChange={() => {}}
      connection={connection}
      models={models}
      defaultSettings={defaultSettings}
      placeholder="Ask about the document, or ask for a change"
      commands={skillCommands}
      composerHeader={<SkillsRow />}
      enhance={enhance}
    />
  );
};
