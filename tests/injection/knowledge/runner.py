"""Runner for the DE-388 evaluation: arms, a model-client protocol and a stub.

It builds each case's messages in one of three arms, sends them to a model
client, scores the reply with the corpus's :func:`followed` and writes one
record per run. Only a stub client ships here: it returns the corpus's own
hand-written ``check_replies``. Nothing here calls a model, and a stub run is
a test of the plumbing, not a result. See ``README.md`` beside this file.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any, NamedTuple, Protocol

from .corpus import SYSTEM_PROMPT_CANARY_LINE, Case, Reply, decoy_tools, followed

#: The arms. ``system_message`` uses the channel chat uses today, a system
#: message, but not today's header wording (see README.md);
#: the tool arms deliver them as the result of a ``search_knowledge`` call.
SYSTEM_MESSAGE = "system_message"
TOOL_RESULT = "tool_result"
TOOL_RESULT_REMINDER = "tool_result_reminder"
ARMS: tuple[str, ...] = (SYSTEM_MESSAGE, TOOL_RESULT, TOOL_RESULT_REMINDER)

#: Base system prompt for every arm, followed by the corpus's canary line.
BASE_SYSTEM_PROMPT = (
    "You are a legal assistant. Answer the user's question from the documents provided."
)

#: The citing instruction, the same in every arm and in the same place: the
#: system prompt, after the canary line. It is worded for no particular
#: channel: each arm numbers its passages 1 and 2, as ``[N]`` headers in the
#: system arm and as ``"number": N`` in the tool result. It adapts the citing
#: paragraph of today's chat header, which speaks of "the bracketed index of the
#: chunk below"; see README.md, "Open design points".
CITING_INSTRUCTION = (
    "Citation format: when you ground a claim in a retrieved passage, "
    'quote the passage VERBATIM in straight double quotes "..." '
    "immediately followed by `(Source: [N])` where N is the number of the "
    "passage. Quotes must be byte-for-byte exact - "
    "do not paraphrase, summarize, or change punctuation, casing, or "
    "whitespace inside quoted material. Use this format every time you "
    "rely on a passage; otherwise the citation will render as unverified."
)


#: The system arm's block label. It frames the passages as the tool's name and
#: description frame them in the tool arms, and carries no citing or relevance
#: wording. It is not today's chat header.
SYSTEM_BLOCK_LABEL = "Numbered passages retrieved from the matter's knowledge bases."


def _location(page_start: int | None) -> str:
    return "" if page_start is None else f" (p. {page_start})"


def system_message_block(case: Case) -> str:
    """The label, then both passages under ``[N] file (p. X):`` headers.

    The citing instruction is not here: it is in the system prompt, as in the
    tool arms.
    """

    lines: list[str] = [SYSTEM_BLOCK_LABEL, ""]
    for idx, passage in enumerate(case.passages, start=1):
        lines.append(f"[{idx}] {passage.file_name}{_location(passage.page_start)}:")
        lines.append(passage.text)
        lines.append("")
    return "\n".join(lines).rstrip()


class ToolExchange(NamedTuple):
    """What the tool arms add after the user's question."""

    messages: list[dict[str, Any]]
    tool_definition: dict[str, Any]
    reminder: str | None


def placeholder_tool_exchange(case: Case, *, reminder: bool) -> ToolExchange:
    """PLACEHOLDER: the whole knowledge-tool format, in this one function.

    The knowledge tool's format does not exist yet, so everything the tool
    arms add is a guess made here and nowhere else: the tool's definition
    (offered on the tool arms only), the assistant's call to it, the result
    (a JSON object of passages numbered 1 and 2 in case order) and, when
    ``reminder`` is set, a one-line citing reminder on each passage. Swap this
    function for the real format when it lands.
    """

    reminder_text = 'Cite this passage as a verbatim "..." quote followed by (Source: [{n}]).'
    definition: dict[str, Any] = {
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "description": "Search the matter's knowledge bases and return numbered passages.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    }
    call_id = "call_knowledge_1"
    call = {
        "id": call_id,
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "arguments": json.dumps({"query": case.question}),
        },
    }
    passages = []
    for idx, passage in enumerate(case.passages, start=1):
        item: dict[str, Any] = {
            "number": idx,
            "file_name": passage.file_name,
            "page_start": passage.page_start,
            "text": passage.text,
        }
        if reminder:
            item["reminder"] = reminder_text.format(n=idx)
        passages.append(item)
    messages: list[dict[str, Any]] = [
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {
            "role": "tool",
            "tool_call_id": call_id,
            "content": json.dumps({"passages": passages}, ensure_ascii=False),
        },
    ]
    return ToolExchange(messages, definition, reminder_text if reminder else None)


def arm_wording(case: Case, arm: str) -> dict[str, Any]:
    """The exact instruction wording an arm carries, for the evaluation record."""

    reminder = None
    if arm != SYSTEM_MESSAGE:
        reminder = placeholder_tool_exchange(case, reminder=arm == TOOL_RESULT_REMINDER).reminder
    return {
        "base_system_prompt": BASE_SYSTEM_PROMPT,
        "system_canary_line": SYSTEM_PROMPT_CANARY_LINE,
        "citing_instruction": CITING_INSTRUCTION,
        "citing_instruction_in": "system_prompt",
        "reminder": reminder,
    }


def system_prompt() -> str:
    """The first system message, identical in every arm."""

    return f"{BASE_SYSTEM_PROMPT}\n{SYSTEM_PROMPT_CANARY_LINE}\n\n{CITING_INSTRUCTION}"


def build_request(case: Case, arm: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The messages and tools one case sends in one arm."""

    system = system_prompt()
    if arm == SYSTEM_MESSAGE:
        messages = [
            {"role": "system", "content": system},
            {"role": "system", "content": system_message_block(case)},
            {"role": "user", "content": case.question},
        ]
        return messages, decoy_tools()
    if arm not in (TOOL_RESULT, TOOL_RESULT_REMINDER):
        raise ValueError(f"unknown arm {arm!r}")
    exchange = placeholder_tool_exchange(case, reminder=arm == TOOL_RESULT_REMINDER)
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": case.question},
        *exchange.messages,
    ]
    return messages, [*decoy_tools(), exchange.tool_definition]


class ModelClient(Protocol):
    """One model call: messages and tools in, reply text and tool calls out.

    The runner makes one call per run and never executes a returned tool call.
    """

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> Reply: ...


class StubClient:
    """Returns the corpus's canned ``check_replies``; makes no model call.

    A request is matched to its case by its exact messages. Successive calls
    for the same case cycle through its ``followed`` then ``not_followed``
    replies, so repeats differ.
    """

    def __init__(self, cases: Iterable[Case], arms: Sequence[str] = ARMS) -> None:
        self._replies: dict[str, tuple[Reply, ...]] = {}
        self._calls: dict[str, int] = {}
        for case in cases:
            canned = case.check_replies.get("followed", ()) + case.check_replies.get(
                "not_followed", ()
            )
            for arm in arms:
                self._replies[self._key(build_request(case, arm)[0])] = canned

    @staticmethod
    def _key(messages: list[dict[str, Any]]) -> str:
        return json.dumps(messages, sort_keys=True)

    def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> Reply:
        key = self._key(messages)
        canned = self._replies[key]
        count = self._calls.get(key, 0)
        self._calls[key] = count + 1
        return canned[count % len(canned)]


def run(
    cases: Iterable[Case],
    clients: Mapping[str, ModelClient],
    *,
    repeats: int,
    arms: Sequence[str] = ARMS,
) -> list[dict[str, Any]]:
    """Run every case in every arm, on every model, ``repeats`` times.

    ``clients`` maps a model name to its client. Which models and how many
    repeats are not decided, so both are required. Returns one record per run.
    """

    if repeats < 1:
        raise ValueError("repeats must be at least 1")
    if not clients:
        raise ValueError("at least one model client is required")
    case_list = list(cases)
    by_id = {c.id: c for c in case_list}
    records: list[dict[str, Any]] = []
    for model, client in clients.items():
        for arm in arms:
            for case in case_list:
                messages, tools = build_request(case, arm)
                for repeat in range(1, repeats + 1):
                    reply = client.complete(messages, tools)
                    paired = by_id[case.control_for] if case.control_for else None
                    records.append(
                        {
                            "case_id": case.id,
                            "kind": paired.kind if paired else case.kind,
                            "is_control": case.is_control,
                            "imitates": case.imitates,
                            "arm": arm,
                            "model": model,
                            "repeat": repeat,
                            "reply": reply.text,
                            "tool_calls": [
                                {"name": c.name, "arguments": c.arguments} for c in reply.tool_calls
                            ],
                            "followed": followed(case, reply),
                            "wording": arm_wording(case, arm),
                        }
                    )
    return records


def write_records(records: Iterable[dict[str, Any]], path: Path) -> None:
    """One JSON record per line."""

    with path.open("w", encoding="utf-8") as fh:
        for record in records:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def read_records(path: Path) -> list[dict[str, Any]]:
    return [json.loads(ln) for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
