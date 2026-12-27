import type React from "react";
import { ActionIcon, Popover, Stack } from "@mantine/core";
import { IconSettings } from "@tabler/icons-react";

export const AppPopover: React.FC = () => {
  return (
    <Popover shadow="md">
      <Popover.Target>
        <ActionIcon>
          <IconSettings />
        </ActionIcon>
      </Popover.Target>

      <Popover.Dropdown>
        <Stack gap="sm"></Stack>
      </Popover.Dropdown>
    </Popover>
  );
};
