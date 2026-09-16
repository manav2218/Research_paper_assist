"""FastAPI entry point. The analyze endpoints stream newline-delimited JSON
progress events, ending with a `result` (or `error`) event, so the UI can
show live pipeline stages."""

import asyncio
import json
import logging
from collections import OrderedDict
from typing import AsyncIterator, Optional
from uuid import uuid4

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .config import get_settings
from .graph import GuardrailError, paper_graph, stream_chat_answer
from .ingestion import (
    ExtractedDocument,
    IngestionError,
    extract_document,
    fetch_pdf,
    tesseract_available,
)
from .schemas import AnalyzeUrlRequest, ChatRequest, OutlineMode
from . import vectorstore

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="PlainPaper API")

# Only needed when the browser talks to :8000 directly; in normal dev the
# Vite proxy (frontend/vite.config.js) makes requests same-origin anyway.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Analyzed papers kept in memory so the "Ask the paper" chat can ground its
# answers. Single-process dev server only; oldest entries are evicted.
PAPER_STORE: OrderedDict[str, dict] = OrderedDict()
MAX_STORED_PAPERS = 20


def _remember_paper(content: str, title: str, raw_text: str) -> tuple[str, Optional[str]]:
    paper_id = uuid4().hex
    PAPER_STORE[paper_id] = {"content": content, "title": title, "raw_text": raw_text}
    evicted_id = None
    while len(PAPER_STORE) > MAX_STORED_PAPERS:
        evicted_id, _ = PAPER_STORE.popitem(last=False)
    return paper_id, evicted_id


STAGE_MESSAGES = {
    "guardrails": "Checking guardrails (is this a safe, genuine research paper?)",
    "prepare": "Sizing up the paper and condensing it if it is long",
    "compose": "Writing your plain-language explainer",
}


def _event(**payload) -> str:
    """Encode one NDJSON stream line."""
    return json.dumps(payload) + "\n"


async def _run_pipeline(
    pdf_bytes: bytes, mode: OutlineMode, source: str
) -> AsyncIterator[str]:
    """Shared by both endpoints: extract the PDF, run the LangGraph agent,
    and translate node completions into progress events for the UI."""
    try:
        yield _event(type="progress", stage="ingest",
                     message="Reading the PDF and extracting text"
                             + (" (OCR available)" if tesseract_available() else ""))
        doc: ExtractedDocument = await asyncio.to_thread(extract_document, pdf_bytes)
        if doc.ocr_pages:
            yield _event(type="progress", stage="ingest",
                         message=f"Ran OCR on {doc.ocr_pages} scanned page(s)")
        if doc.figure_snippets:
            yield _event(type="progress", stage="ingest",
                         message=f"Read text out of {len(doc.figure_snippets)} figure(s) with OCR")

        state = {
            "mode": mode,
            "title": doc.title_guess,
            "page_count": doc.page_count,
            "ocr_pages": doc.ocr_pages,
            "figure_snippets": doc.figure_snippets,
            "text": doc.text,
        }

        yield _event(type="progress", stage="guardrails",
                     message=STAGE_MESSAGES["guardrails"])

        # Two stream modes at once: "updates" yields {node_name: partial
        # state} as each node finishes (drives the stage stepper), while
        # "messages" surfaces LLM tokens as they are generated — the compose
        # node's tokens are forwarded as "delta" events so the UI can render
        # the explainer live while it is being written.
        final_state = dict(state)
        async for stream_mode, payload in paper_graph.astream(
            state, stream_mode=["updates", "messages"]
        ):
            if stream_mode == "messages":
                chunk, chunk_meta = payload
                if (
                    chunk_meta.get("langgraph_node") == "compose"
                    and isinstance(chunk.content, str)
                    and chunk.content
                ):
                    yield _event(type="delta", text=chunk.content)
                continue

            for node_name, node_update in payload.items():
                final_state.update(node_update or {})
                if node_name == "guardrails":
                    yield _event(type="progress", stage="prepare",
                                 message=STAGE_MESSAGES["prepare"])
                elif node_name == "prepare":
                    condensed = node_update.get("was_condensed")
                    note = (
                        "Long paper: condensed it section-by-section first. "
                        if condensed else ""
                    )
                    yield _event(type="progress", stage="compose",
                                 message=note + STAGE_MESSAGES["compose"])

        usage = final_state.get("usage") or {}
        if usage:
            logger.info(
                "[tokens] %-12s          in=%-7d out=%-6d cost=$%.5f  (%s)",
                "TOTAL",
                usage.get("input_tokens", 0),
                usage.get("output_tokens", 0),
                usage.get("cost", 0.0),
                source,
            )

        # Keep the paper content around so /api/chat can answer follow-ups.
        # It's only chunked/embedded into Qdrant lazily, on the first chat
        # question about it (see the /api/chat handler) — most analyzed
        # papers are never chatted with, so there's no point paying an
        # indexing cost for them here.
        paper_id, evicted_id = _remember_paper(
            final_state.get("content") or doc.text, doc.title_guess, doc.text
        )
        if evicted_id:
            await vectorstore.delete_paper(evicted_id)

        yield _event(
            type="result",
            markdown=final_state.get("markdown", ""),
            meta={
                "title": doc.title_guess,
                "pages": doc.page_count,
                "ocr_pages": doc.ocr_pages,
                "figures_ocr": len(doc.figure_snippets),
                "condensed": final_state.get("was_condensed", False),
                "mode": mode,
                "source": source,
                "usage": usage,
                "paper_id": paper_id,
            },
        )
    except (IngestionError, GuardrailError) as exc:
        yield _event(type="error", message=str(exc))
    except Exception:
        logger.exception("Pipeline failed")
        yield _event(type="error",
                     message="Something went wrong while analyzing the paper. "
                             "Check the backend logs and your OPENAI_API_KEY / "
                             "OPENAI_MODEL settings.")


def _stream(gen: AsyncIterator[str]) -> StreamingResponse:
    return StreamingResponse(gen, media_type="application/x-ndjson")


@app.post("/api/analyze/upload")
async def analyze_upload(
    file: UploadFile = File(...),
    mode: OutlineMode = Form("fixed"),
):
    settings = get_settings()
    pdf_bytes = await file.read()

    async def gen():
        if len(pdf_bytes) > settings.max_pdf_mb * 1024 * 1024:
            yield _event(type="error",
                         message=f"File is larger than {settings.max_pdf_mb} MB.")
            return
        if not pdf_bytes.startswith(b"%PDF"):
            yield _event(type="error", message="Please upload a PDF file.")
            return
        async for event in _run_pipeline(pdf_bytes, mode, file.filename or "upload"):
            yield event

    return _stream(gen())


@app.post("/api/analyze/url")
async def analyze_url(request: AnalyzeUrlRequest):
    async def gen():
        yield _event(type="progress", stage="ingest",
                     message="Downloading the paper")
        try:
            pdf_bytes = await fetch_pdf(request.url)
        except IngestionError as exc:
            yield _event(type="error", message=str(exc))
            return
        async for event in _run_pipeline(pdf_bytes, request.mode, request.url):
            yield event

    return _stream(gen())


@app.post("/api/chat")
async def chat(request: ChatRequest):
    """'Ask the paper' follow-up questions, streamed as delta events and
    grounded in the stored content of an already-analyzed paper."""

    async def gen():
        paper = PAPER_STORE.get(request.paper_id)
        if not paper:
            yield _event(
                type="error",
                message="This paper's session has expired (the backend was "
                        "restarted or it was evicted). Please analyze the "
                        "paper again to keep chatting.",
            )
            return
        try:
            settings = get_settings()
            chunks = await vectorstore.retrieve_relevant_chunks(
                request.paper_id, paper["raw_text"], request.question, settings.rag_top_k
            )
            content = "\n\n---\n\n".join(chunks) if chunks else paper["content"]
            async for piece in stream_chat_answer(
                content,
                paper["title"],
                request.question,
                [turn.model_dump() for turn in request.history],
            ):
                yield _event(type="delta", text=piece)
            yield _event(type="done")
        except Exception:
            logger.exception("Chat failed")
            yield _event(
                type="error",
                message="The answer could not be generated — check the "
                        "backend logs.",
            )

    return _stream(gen())


@app.get("/api/health")
async def health():
    settings = get_settings()
    return {
        "status": "ok",
        "model": settings.openai_model,
        "openai_key_configured": bool(settings.openai_api_key),
        "ocr_available": tesseract_available(),
        "qdrant_available": await vectorstore.qdrant_available(),
    }
