import type React from "react";
import { useRef } from "react";
import { Box, Button, Flex, Loader, LoadingOverlay, Progress, Stack, Text } from "@mantine/core";
import type { ChatBlock } from "@/components/chatPanel/chatPanelTypes";

type Props = {
  block?: ChatBlock | null;
  children: React.ReactNode;
};

const BlockMessage = ({ block }: { block: ChatBlock }) => (
  <Stack align="center" gap={6} role="status" aria-live="polite" maw={320} ta="center">
    {!block.retry && <Loader size="sm" />}
    <Text size="sm" fw={500}>
      {block.message}
    </Text>
    {block.detail && (
      <Text size="xs" c="dimmed">
        {block.detail}
      </Text>
    )}
    {block.retry && <Button onClick={block.retry}>Try again</Button>}
    {block.progress !== undefined && <Progress value={block.progress} size="sm" w={240} />}
  </Stack>
);

// The frame both chat panels sit in. While `block` is set the content underneath
// is inert, so keyboard and screen readers can't reach it any more than a mouse
// can: a faded overlay alone would still let someone Tab into the composer and
// send a message the parent hasn't finished preparing context for.
export const BlockingFrame = ({ block, children }: Props) => {
  // Keep the last message on screen while the overlay fades out.
  const lastBlock = useRef<ChatBlock | null>(null);
  if (block) lastBlock.current = block;
  const shown = block ?? lastBlock.current;

  return (
    <Box pos="relative" h="100%" aria-busy={!!block}>
      {/* `inert` is typed from React 19; @types/react here is still 18. */}
      <Flex direction="column" h="100%" mih={0} {...({ inert: !!block } as object)}>
        {children}
      </Flex>
      <LoadingOverlay
        visible={!!block}
        zIndex={30}
        overlayProps={{ blur: 2, radius: 0 }}
        transitionProps={{ duration: 150 }}
        loaderProps={{ children: shown ? <BlockMessage block={shown} /> : null }}
      />
    </Box>
  );
};
