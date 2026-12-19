import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Box, Overlay, Stack, Text } from "@mantine/core";
import { Icon } from "@/components/Icon";

type Props = {
  /** Off while the panel is blocked, or when this chat takes no uploads. */
  enabled: boolean;
  onFiles: (files: File[]) => void;
  /** The limits, shown under the prompt while dragging. */
  hint?: string;
  children: React.ReactNode;
};

// Only a drag that carries files counts. Text being dragged around the page, a
// selection or a link, must not light this up or be swallowed.
const carriesFiles = (event: React.DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes("Files");

// Makes everything inside it a drop target for files, with an overlay while one is
// being dragged over. Built on plain drag events and not Mantine's Dropzone, which
// is a standalone drop box: it puts a border, padding and a solid background on
// whatever it wraps, swaps that background while dragging, and sets
// `user-select: none`, which would stop people selecting text in the chat.
export const FileDropArea = ({ enabled, onFiles, hint, children }: Props) => {
  const [dragging, setDragging] = useState(false);
  // dragenter and dragleave fire for every child the pointer crosses, so a plain
  // flag flickers; counting enters and leaves says when the pointer really left.
  const depth = useRef(0);

  useEffect(() => {
    if (!enabled) {
      depth.current = 0;
      setDragging(false);
    }
  }, [enabled]);

  const handlers = enabled
    ? {
        onDragEnter: (event: React.DragEvent) => {
          if (!carriesFiles(event)) return;
          event.preventDefault();
          depth.current += 1;
          setDragging(true);
        },
        onDragOver: (event: React.DragEvent) => {
          if (!carriesFiles(event)) return;
          // Without this the browser refuses the drop and opens the file instead.
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        },
        onDragLeave: (event: React.DragEvent) => {
          if (!carriesFiles(event)) return;
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) setDragging(false);
        },
        onDrop: (event: React.DragEvent) => {
          if (!carriesFiles(event)) return;
          event.preventDefault();
          depth.current = 0;
          setDragging(false);
          onFiles(Array.from(event.dataTransfer.files));
        },
      }
    : {};

  return (
    <Box
      data-file-drop={enabled ? "" : undefined}
      pos="relative"
      style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
      {...handlers}
    >
      {children}
      {dragging && (
        // pointer-events off, so the drop lands on the area underneath and the
        // overlay can't itself trigger a dragleave.
        <Overlay
          center
          zIndex={25}
          color="var(--mantine-color-body)"
          backgroundOpacity={0.85}
          style={{
            pointerEvents: "none",
            border: "2px dashed var(--mantine-primary-color-filled)",
            borderRadius: "var(--mantine-radius-md)",
          }}
        >
          <Stack align="center" gap={4}>
            <Icon.CloudUpload size={32} />
            <Text fw={600}>Drop files to add them to this chat</Text>
            {hint && (
              <Text size="xs" c="dimmed">
                {hint}
              </Text>
            )}
          </Stack>
        </Overlay>
      )}
    </Box>
  );
};
