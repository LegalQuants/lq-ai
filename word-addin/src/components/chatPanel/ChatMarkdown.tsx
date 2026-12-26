import type React from "react";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Code, Table, Typography } from "@mantine/core";

// Assistant text. Mantine's Typography supplies the spacing for headings, lists
// and quotes; only the elements it does not style well (code, tables) are mapped
// to Mantine components. Memoised because the thread re-renders on every streamed
// chunk and every earlier message is unchanged.
export const ChatMarkdown: React.FC<{ children: string }> = memo(({ children }) => (
  <Typography fz="sm" style={{ overflowWrap: "anywhere" }}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        // Answers and tool errors must never fetch content from an image host.
        img: ({ alt }) => <span>{alt || "Image omitted"}</span>,
        pre: ({ children: inner }) => <>{inner}</>,
        code: ({ className, children: inner }) => {
          const text = String(inner).replace(/\n$/, "");
          const isBlock = /language-/.test(className ?? "") || text.includes("\n");
          return isBlock ? (
            <Code block style={{ whiteSpace: "pre-wrap" }}>
              {text}
            </Code>
          ) : (
            <Code>{text}</Code>
          );
        },
        table: ({ children: inner }) => (
          <Table withTableBorder withColumnBorders fz="xs" my="xs">
            {inner}
          </Table>
        ),
        thead: ({ children: inner }) => <Table.Thead>{inner}</Table.Thead>,
        tbody: ({ children: inner }) => <Table.Tbody>{inner}</Table.Tbody>,
        tr: ({ children: inner }) => <Table.Tr>{inner}</Table.Tr>,
        th: ({ children: inner }) => <Table.Th>{inner}</Table.Th>,
        td: ({ children: inner }) => <Table.Td>{inner}</Table.Td>,
        a: ({ href, children: inner }) => (
          <a href={href} target="_blank" rel="noreferrer noopener">
            {inner}
          </a>
        ),
      }}
    >
      {children}
    </ReactMarkdown>
  </Typography>
));
ChatMarkdown.displayName = "ChatMarkdown";
