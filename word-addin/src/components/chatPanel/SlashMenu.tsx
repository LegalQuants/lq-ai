import React, { useEffect, useRef } from "react";
import { Box, Group, Paper, ScrollArea, Stack, Text, UnstyledButton } from "@mantine/core";
import { Icon } from "@/components/Icon";
import type { SlashCommand } from "@/components/chatPanel/chatPanelTypes";

type Props = {
  items: SlashCommand[];
  selected: number;
  onSelect: (command: SlashCommand) => void;
  onHover: (index: number) => void;
};

// Sits directly above the composer's left edge, like assistant-ui's trigger popover,
// rather than floating at the caret: a chat input is one or two lines, so the caret
// position adds nothing and a fixed anchor never clips off-screen. Narrower than the
// composer, and with a deeper shadow than the other menus, so it reads as floating
// over the thread.
export const SlashMenu: React.FC<Props> = ({ items, selected, onSelect, onHover }) => {
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <Paper
      withBorder
      shadow="lg"
      p={2}
      pos="absolute"
      left={0}
      w={260}
      maw="100%"
      bottom="calc(100% + 4px)"
      style={{ zIndex: 20 }}
    >
      <ScrollArea.Autosize mah={260} type="auto">
        <Stack gap={0}>
          {items.length === 0 && (
            <Text size="sm" c="dimmed" p="xs">
              No matching commands
            </Text>
          )}
          {items.map((command, index) => {
            const isActive = index === selected;
            const showGroup = command.group && command.group !== items[index - 1]?.group;
            return (
              <React.Fragment key={command.id}>
                {showGroup && (
                  <Text size="xs" c="dimmed" fw={600} px="xs" pt={index === 0 ? 4 : "xs"} pb={2}>
                    {command.group}
                  </Text>
                )}
                <UnstyledButton
                  ref={isActive ? active : undefined}
                  // mousedown, not click: click fires after the editor has lost
                  // focus, and the suggestion plugin exits on blur.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onSelect(command);
                  }}
                  onMouseMove={() => onHover(index)}
                  px={8}
                  py={4}
                  style={{
                    borderRadius: "var(--mantine-radius-sm)",
                    background: isActive ? "var(--mantine-color-default-hover)" : "transparent",
                  }}
                >
                  <Group gap="sm" wrap="nowrap">
                    <Box c="dimmed" style={{ display: "flex" }}>
                      {command.kind === "action" ? (
                        <Icon.Command size={16} />
                      ) : (
                        <Icon.Sparkles size={16} />
                      )}
                    </Box>
                    <Stack gap={0}>
                      <Text size="sm" fw={500}>
                        /{command.label}
                      </Text>
                      {command.description && (
                        <Text size="xs" c="dimmed">
                          {command.description}
                        </Text>
                      )}
                    </Stack>
                  </Group>
                </UnstyledButton>
              </React.Fragment>
            );
          })}
        </Stack>
      </ScrollArea.Autosize>
    </Paper>
  );
};
