import type React from "react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Center,
  Loader,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Icon } from "@/components/Icon";
import { ChatMessageView } from "@/components/chatPanel/ChatMessageView";
import type {
  ChatMessage,
  RenderChip,
  ToolPreviewProps,
} from "@/components/chatPanel/chatPanelTypes";

type Props<T> = {
  welcome?: { title: string; subtitle?: string };
  suggestions?: ReadonlyArray<string>;
  previews?: Record<string, (props: ToolPreviewProps<T>) => React.ReactNode>;
  /** Only tool previews read it; chats with no business object omit it. */
  value?: T;
  messages: ChatMessage[];
  isLoading: boolean;
  error?: Error;
  /** Omit when the owner cannot regenerate (controlled chats); hides the button. */
  onReload?: () => void;
  onApprove?: (approvalId: string, approved: boolean) => void;
  onSuggestion?: (text: string) => void;
  /** Content shown under a message, e.g. the action buttons of a ChatItem block. */
  renderExtras?: (message: ChatMessage) => React.ReactNode;
  /** Shown above everything else in the thread, e.g. the documents the parent supplied. */
  header?: React.ReactNode;
  /**
   * Things that happened between messages, such as a file the user added.
   * `afterMessages` is how many messages came before it.
   */
  inserts?: ReadonlyArray<{ key: string; afterMessages: number; node: React.ReactNode }>;
  /** How the chips in sent messages look. */
  renderChip?: RenderChip;
  /** Show Copy under each finished reply. On unless false. */
  canCopy?: boolean;
};

// Within this many pixels of the end counts as "at the bottom": sub-pixel
// rounding and a half-rendered line must not read as the user scrolling away.
const STICK_THRESHOLD = 48;

export const ChatThread = <T,>({
  welcome,
  suggestions,
  previews,
  value,
  messages,
  isLoading,
  error,
  onReload,
  onApprove,
  onSuggestion,
  renderExtras,
  header,
  inserts,
  renderChip,
  canCopy,
}: Props<T>) => {
  const viewport = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [away, setAway] = useState(false);

  const toBottom = useCallback((smooth = false) => {
    const el = viewport.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // Follow the stream only while the reader is at the end. Yanking the view back
  // down every chunk makes it impossible to read anything above.
  useEffect(() => {
    if (stuck.current) toBottom();
  }, [messages, isLoading, inserts?.length, toBottom]);

  const onScroll = useCallback(({ y }: { x: number; y: number }) => {
    const el = viewport.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.clientHeight - y < STICK_THRESHOLD;
    stuck.current = atEnd;
    setAway(!atEnd);
  }, []);

  const last = messages.at(-1);
  const waiting = isLoading && last?.role === "user";
  // Files added before anything was said are already something to look at.
  const empty = messages.length === 0 && !inserts?.length;

  // An insert past the end (a file added, then the conversation cleared) sits at the end.
  const insertsAfter = (count: number) =>
    inserts
      ?.filter((insert) => Math.min(insert.afterMessages, messages.length) === count)
      .map((insert) => <Fragment key={insert.key}>{insert.node}</Fragment>);

  return (
    <Box data-chat-thread="" pos="relative" style={{ flex: 1, minHeight: 0 }}>
      <ScrollArea h="100%" viewportRef={viewport} onScrollPositionChange={onScroll} type="auto">
        <Stack gap="sm" maw={768} mx="auto" px={8} py={8} mih="100%">
          {header}

          {empty && (
            <Center style={{ flex: 1 }} py="md">
              <Stack align="center" gap="xs" w="100%">
                <Icon.Sparkles size={28} />
                <Stack gap={4} align="center">
                  <Title order={3} fw={600}>
                    {welcome?.title ?? "How can I help?"}
                  </Title>
                  {welcome?.subtitle && (
                    <Text c="dimmed" size="sm" ta="center">
                      {welcome.subtitle}
                    </Text>
                  )}
                </Stack>
                {!!suggestions?.length && onSuggestion && (
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" w="100%">
                    {suggestions.map((suggestion) => (
                      <Button
                        key={suggestion}
                        variant="default"
                        h="auto"
                        py={4}
                        justify="flex-start"
                        styles={{ label: { whiteSpace: "normal", textAlign: "left" } }}
                        onClick={() => onSuggestion(suggestion)}
                      >
                        <Text size="sm" fw={400}>
                          {suggestion}
                        </Text>
                      </Button>
                    ))}
                  </SimpleGrid>
                )}
              </Stack>
            </Center>
          )}

          {insertsAfter(0)}

          {messages.map((message, index) => {
            const isLast = index === messages.length - 1;
            return (
              <Fragment key={message.id}>
                <ChatMessageView
                  message={message}
                  value={value as T}
                  streaming={isLoading && isLast && message.role === "assistant"}
                  canReload={!!onReload && isLast && message.role === "assistant" && !isLoading}
                  previews={previews}
                  onReload={onReload}
                  onApprove={onApprove}
                  extras={renderExtras?.(message)}
                  renderChip={renderChip}
                  canCopy={canCopy}
                />
                {insertsAfter(index + 1)}
              </Fragment>
            );
          })}

          {waiting && <Loader size="xs" type="dots" />}

          {error && (
            <Alert color="red" variant="light" title="Something went wrong">
              {error.message}
            </Alert>
          )}
        </Stack>
      </ScrollArea>

      {away && (
        <ActionIcon
          variant="default"
          size="lg"
          aria-label="Scroll to bottom"
          pos="absolute"
          bottom={12}
          left="50%"
          style={{ transform: "translateX(-50%)", boxShadow: "var(--mantine-shadow-sm)" }}
          onClick={() => {
            stuck.current = true;
            toBottom(true);
          }}
        >
          <Icon.ChevronDown size={16} />
        </ActionIcon>
      )}
    </Box>
  );
};
