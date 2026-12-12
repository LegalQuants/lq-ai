import { Alert, Box, Text } from "@mantine/core";
import { Icon } from "@/components/Icon";

type Props = {
  problems: ReadonlyArray<string>;
  onDismiss: () => void;
};

// Why some of the files just offered weren't added. Shown in the tray's place, in
// the panel, and not as a toast, so it sits next to the thing that was dropped.
export const AttachmentProblems = ({ problems, onDismiss }: Props) => {
  if (problems.length === 0) return null;
  return (
    <Box maw={768} mx="auto" w="100%" px={6} pb={4}>
      <Alert
        color="gray"
        variant="light"
        icon={<Icon.Warning size={16} />}
        p="xs"
        withCloseButton
        closeButtonLabel="Dismiss"
        onClose={onDismiss}
      >
        {problems.map((problem) => (
          <Text key={problem} size="xs">
            {problem}
          </Text>
        ))}
      </Alert>
    </Box>
  );
};
