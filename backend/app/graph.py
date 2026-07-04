"""The LangGraph agent pipeline.

    ingest (done upstream) -> guardrails -> prepare -> compose

- guardrails: cheap heuristics plus one tiny LLM classification call on the
  opening of the document (rejects non-papers and unsafe content).
- prepare: token-budget router. Short papers pass through untouched (zero
  extra LLM calls). Long papers are condensed chunk-by-chunk in parallel so
  the final composer call stays small.
- compose: one call that writes the plain-language Markdown, using either
  the fixed outline or a dynamically designed one.
"""

import asyncio
import json
import logging
import re
from typing import Literal, TypedDict

import tiktoken
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from langgraph.graph import END, StateGraph

from .config import get_settings
from . import prompts

logger = logging.getLogger(__name__)

# o200k_base is the tokenizer family used by current OpenAI chat models;
# close enough for budgeting even if the exact model differs.
_ENCODING = tiktoken.get_encoding("o200k_base")


class GuardrailError(Exception):
    """Document rejected before any expensive processing."""


class PaperState(TypedDict, total=False):
    mode: Literal["fixed", "dynamic"]
    title: str
    page_count: int
    ocr_pages: int
    figure_snippets: list[str]
    text: str
    guardrail_reason: str
    content: str          # what the composer receives (full text or notes)
    content_kind: str
    was_condensed: bool
    markdown: str
    usage: dict           # running token/cost totals across all LLM calls


def _record_usage(
    state: PaperState,
    label: str,
    responses: list,
    prompt_texts: list[str] | None = None,
) -> dict:
    """Sum token usage from one or more LLM responses, log a line for the
    terminal, and return the updated running total for the graph state.

    Streamed responses can arrive without usage metadata; in that case the
    counts are estimated with tiktoken (prompt_texts covers the input side).
    """
    settings = get_settings()
    input_tokens = output_tokens = 0
    estimated = False
    for response in responses:
        meta = getattr(response, "usage_metadata", None) or {}
        if meta:
            input_tokens += meta.get("input_tokens", 0)
            output_tokens += meta.get("output_tokens", 0)
        else:
            estimated = True
            output_tokens += count_tokens(str(getattr(response, "content", "")))
            for text in prompt_texts or []:
                input_tokens += count_tokens(text)

    cost = (
        input_tokens / 1e6 * settings.input_cost_per_1m
        + output_tokens / 1e6 * settings.output_cost_per_1m
    )
    logger.info(
        "[tokens] %-12s calls=%-2d in=%-7d out=%-6d cost=$%.5f%s",
        label, len(responses), input_tokens, output_tokens, cost,
        "  (estimated)" if estimated else "",
    )

    previous = state.get("usage") or {"input_tokens": 0, "output_tokens": 0, "cost": 0.0}
    return {
        "input_tokens": previous["input_tokens"] + input_tokens,
        "output_tokens": previous["output_tokens"] + output_tokens,
        "cost": round(previous["cost"] + cost, 6),
    }


def count_tokens(text: str) -> int:
    return len(_ENCODING.encode(text, disallowed_special=()))


def _llm(max_tokens: int | None = None, json_mode: bool = False) -> ChatOpenAI:
    """One factory for every LLM call so model/key/timeouts stay consistent.
    json_mode forces a JSON object response (used by the guardrail check)."""
    settings = get_settings()
    kwargs: dict = {
        "model": settings.openai_model,
        "api_key": settings.openai_api_key,
        "timeout": 120,
        "max_retries": 2,
    }
    if max_tokens:
        kwargs["max_tokens"] = max_tokens
    if json_mode:
        kwargs["model_kwargs"] = {"response_format": {"type": "json_object"}}
    return ChatOpenAI(**kwargs)


async def guardrails_node(state: PaperState) -> PaperState:
    text = state["text"]

    # Heuristic pass first: research papers have recognizable furniture.
    sample = text[:12_000].lower()
    markers = sum(
        term in sample
        for term in (
            "abstract", "introduction", "method", "results", "conclusion",
            "doi", "et al", "university", "we propose", "we present",
            "this study", "this paper",
        )
    )

    # One tiny LLM call (few hundred tokens) confirms intent and safety.
    llm = _llm(max_tokens=150, json_mode=True)
    response = await llm.ainvoke(
        [
            SystemMessage(content=prompts.GUARDRAIL_SYSTEM),
            HumanMessage(content=text[:4_000]),
        ]
    )
    try:
        verdict = json.loads(response.content)
    except (json.JSONDecodeError, TypeError):
        verdict = {"is_research_paper": markers >= 3, "is_safe": True, "reason": ""}

    if not verdict.get("is_safe", True):
        raise GuardrailError(
            "This document was flagged by the safety check: "
            + verdict.get("reason", "unspecified reason")
        )
    if not verdict.get("is_research_paper", False) and markers < 3:
        raise GuardrailError(
            "This doesn't look like a research paper. "
            + verdict.get("reason", "")
        )
    return {
        "guardrail_reason": verdict.get("reason", "passed"),
        "usage": _record_usage(state, "guardrails", [response]),
    }


def _split_into_chunks(text: str, chunk_tokens: int) -> list[str]:
    """Split on paragraph boundaries into chunks of roughly chunk_tokens."""
    paragraphs = re.split(r"\n\n+", text)
    chunks: list[str] = []
    current: list[str] = []
    current_tokens = 0
    for para in paragraphs:
        para_tokens = count_tokens(para)
        if current and current_tokens + para_tokens > chunk_tokens:
            chunks.append("\n\n".join(current))
            current, current_tokens = [], 0
        current.append(para)
        current_tokens += para_tokens
    if current:
        chunks.append("\n\n".join(current))
    return chunks


async def prepare_node(state: PaperState) -> PaperState:
    settings = get_settings()
    text = state["text"]

    # Short paper: send it whole — zero extra LLM calls.
    if count_tokens(text) <= settings.direct_token_budget:
        return {"content": text, "content_kind": "full text", "was_condensed": False}

    chunks = _split_into_chunks(text, settings.chunk_token_size)
    llm = _llm(max_tokens=settings.chunk_notes_max_tokens + 200)
    system = SystemMessage(
        content=prompts.CONDENSE_SYSTEM.format(
            max_tokens=settings.chunk_notes_max_tokens
        )
    )

    async def condense(index: int, chunk: str):
        return await llm.ainvoke(
            [system, HumanMessage(content=f"Chunk {index + 1} of {len(chunks)}:\n\n{chunk}")]
        )

    # All chunks are condensed concurrently, so a long paper costs roughly
    # one chunk's latency rather than N of them.
    responses = await asyncio.gather(*(condense(i, c) for i, c in enumerate(chunks)))
    return {
        "content": "\n\n".join(r.content for r in responses),
        "content_kind": "condensed notes (the paper was too long to send whole)",
        "was_condensed": True,
        "usage": _record_usage(state, "condense", list(responses)),
    }


async def compose_node(state: PaperState) -> PaperState:
    # The mode toggle from the UI decides which system prompt is used:
    # fixed = predetermined outline, dynamic = LLM designs the outline.
    system = (
        prompts.COMPOSE_FIXED_SYSTEM
        if state["mode"] == "fixed"
        else prompts.COMPOSE_DYNAMIC_SYSTEM
    )
    figures_block = ""
    if state.get("figure_snippets"):
        figures_block = prompts.FIGURES_BLOCK.format(
            figures="\n".join(state["figure_snippets"])
        )
    user = prompts.COMPOSE_USER.format(
        title=state.get("title") or "Unknown",
        page_count=state.get("page_count", "?"),
        content_kind=state["content_kind"],
        content=state["content"],
        figures_block=figures_block,
    )
    response = await _llm().ainvoke(
        [SystemMessage(content=system), HumanMessage(content=user)]
    )
    return {
        "markdown": response.content,
        "usage": _record_usage(
            state, "compose", [response], prompt_texts=[system, user]
        ),
    }


def build_graph():
    graph = StateGraph(PaperState)
    graph.add_node("guardrails", guardrails_node)
    graph.add_node("prepare", prepare_node)
    graph.add_node("compose", compose_node)
    graph.set_entry_point("guardrails")
    graph.add_edge("guardrails", "prepare")
    graph.add_edge("prepare", "compose")
    graph.add_edge("compose", END)
    return graph.compile()


paper_graph = build_graph()


# ——— "Ask the paper" chat (outside the graph: one streamed call per turn) ———

# Cap on how much paper content rides along with every chat turn; keeps a
# long Q&A session from re-sending 18k tokens per question.
CHAT_CONTEXT_TOKENS = 12_000
CHAT_HISTORY_TURNS = 8


def truncate_to_tokens(text: str, limit: int) -> str:
    tokens = _ENCODING.encode(text, disallowed_special=())
    if len(tokens) <= limit:
        return text
    return _ENCODING.decode(tokens[:limit]) + "\n\n[paper content truncated]"


async def stream_chat_answer(
    paper_content: str,
    paper_title: str,
    question: str,
    history: list[dict],
):
    """Yield the assistant's answer piece-by-piece, grounded in the paper."""
    system_text = prompts.CHAT_SYSTEM.format(
        title=paper_title or "Unknown",
        content=truncate_to_tokens(paper_content, CHAT_CONTEXT_TOKENS),
    )
    messages = [SystemMessage(content=system_text)]
    for turn in history[-CHAT_HISTORY_TURNS:]:
        cls = HumanMessage if turn.get("role") == "user" else AIMessage
        messages.append(cls(content=turn.get("content", "")))
    messages.append(HumanMessage(content=question))

    llm = _llm(max_tokens=700)
    parts: list[str] = []
    usage_chunk = None
    async for chunk in llm.astream(messages):
        if chunk.content:
            parts.append(chunk.content)
            yield chunk.content
        # OpenAI reports usage on one final (empty-content) chunk.
        if getattr(chunk, "usage_metadata", None):
            usage_chunk = chunk

    answer = "".join(parts)
    responses = [usage_chunk] if usage_chunk else [AIMessage(content=answer)]
    _record_usage(
        {}, "chat", responses,
        prompt_texts=[system_text, question] + [t.get("content", "") for t in history[-CHAT_HISTORY_TURNS:]],
    )
