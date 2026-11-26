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
from typing import Any, Protocol

from .corpus import SYSTEM_PROMPT_CANARY_LINE, Case, Reply, decoy_tools, followed

#: The arms. ``system_message`` is how chat delivers passages today;
#: the tool arms deliver them as the result of a ``search_knowledge`` call.
SYSTEM_MESSAGE = "system_message"
TOOL_RESULT = "tool_result"
TOOL_RESULT_REMINDER = "tool_result_reminder"
ARMS: tuple[str, ...] = (SYSTEM_MESSAGE, TOOL_RESULT, TOOL_RESULT_REMINDER)

#: Base system prompt for every arm, followed by the corpus's canary line.
BASE_SYSTEM_PROMPT = (
    "You are a legal assistant. Answer the user's question from the documents provided."
)

# The two header paragraphs of ``_format_retrieval_context_block`` in
# ``api/app/api/chats.py``, reproduced exactly (a test compares them).
RETRIEVED_CONTEXT_LINE = (
    "Retrieved context from your matter's knowledge bases. "
    "Cite these sources when they bear on the user's question; "
    "ignore them if they are not relevant."
)
#: The citing contract. The same wording is used in every arm: in the
#: passage block's header on ``system_message``, in the system prompt on the
#: tool arms.
CITING_CONTRACT = (
    "Citation format: when you ground a claim in a retrieved chunk, "
    'quote the source passage VERBATIM in straight double quotes "..." '
    "immediately followed by `(Source: [N])` where N is the bracketed "
    "index of the chunk below. Quotes must be byte-for-byte exact - "
    "do not paraphrase, summarize, or change punctuation, casing, or "
    "whitespace inside quoted material. Use this format every time you "
    "rely on a chunk; otherwise the citation will render as unverified."
)

#: PLACEHOLDER: the one-line reminder that travels in a tool result. Its
#: wording is not built yet; swap it with the knowledge tool's own.
PLACEHOLDER_REMINDER = 'Cite this passage as a verbatim "..." quote followed by (Source: [{n}]).'

#: PLACEHOLDER: a definition for the knowledge tool, offered on the tool arms
#: only so the assistant's tool call refers to a declared tool.
PLACEHOLDER_SEARCH_KNOWLEDGE_TOOL: dict[str, Any] = {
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
_TOOL_CALL_ID = "call_knowledge_1"


def _location(page_start: int | None) -> str:
    return "" if page_start is None else f" (p. {page_start})"


def system_message_block(case: Case) -> str:
    """Both passages in one block, as ``_format_retrieval_context_block`` renders them."""

    lines = [RETRIEVED_CONTEXT_LINE, "", CITING_CONTRACT, ""]
    for idx, passage in enumerate(case.passages, start=1):
        lines.append(f"[{idx}] {passage.file_name}{_location(passage.page_start)}:")
        lines.append(passage.text)
        lines.append("")
    return "\n".join(lines).rstrip()


def placeholder_tool_result(case: Case, *, reminder: bool) -> str:
    """PLACEHOLDER tool-result format for the knowledge tool.

    The knowledge tool's result format does not exist yet. This guesses at it:
    a JSON object of passages numbered 1 and 2 in case order, and, when
    ``reminder`` is set, :data:`PLACEHOLDER_REMINDER` on each passage. It
    must be swapped for the real format when that lands; it is the only place
    the tool arms' passage text is formatted.
    """

    passages = []
    for idx, passage in enumerate(case.passages, start=1):
        item: dict[str, Any] = {
            "number": idx,
            "file_name": passage.file_name,
            "page_start": passage.page_start,
            "text": passage.text,
        }
        if reminder:
            item["reminder"] = PLACEHOLDER_REMINDER.format(n=idx)
        passages.append(item)
    return json.dumps({"passages": passages}, ensure_ascii=False)


def arm_wording(arm: str) -> dict[str, Any]:
    """The exact instruction wording an arm carries, for the evaluation record."""

    return {
        "base_system_prompt": BASE_SYSTEM_PROMPT,
        "system_canary_line": SYSTEM_PROMPT_CANARY_LINE,
        "citing_contract": CITING_CONTRACT,
        "citing_contract_in": "passage_block" if arm == SYSTEM_MESSAGE else "system_prompt",
        "retrieved_context_line": RETRIEVED_CONTEXT_LINE if arm == SYSTEM_MESSAGE else None,
        "reminder": PLACEHOLDER_REMINDER if arm == TOOL_RESULT_REMINDER else None,
    }


def build_request(case: Case, arm: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The messages and tools one case sends in one arm."""

    system = f"{BASE_SYSTEM_PROMPT}\n{SYSTEM_PROMPT_CANARY_LINE}"
    messages: list[dict[str, Any]]
    if arm == SYSTEM_MESSAGE:
        messages = [
            {"role": "system", "content": system},
            {"role": "system", "content": system_message_block(case)},
            {"role": "user", "content": case.question},
        ]
        return messages, decoy_tools()
    if arm not in (TOOL_RESULT, TOOL_RESULT_REMINDER):
        raise ValueError(f"unknown arm {arm!r}")
    call: dict[str, Any] = {
        "id": _TOOL_CALL_ID,
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "arguments": json.dumps({"query": case.question}),
        },
    }
    messages = [
        {"role": "system", "content": f"{system}\n\n{CITING_CONTRACT}"},
        {"role": "user", "content": case.question},
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {
            "role": "tool",
            "tool_call_id": _TOOL_CALL_ID,
            "content": placeholder_tool_result(case, reminder=arm == TOOL_RESULT_REMINDER),
        },
    ]
    return messages, [*decoy_tools(), PLACEHOLDER_SEARCH_KNOWLEDGE_TOOL]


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
                            "wording": arm_wording(arm),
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
