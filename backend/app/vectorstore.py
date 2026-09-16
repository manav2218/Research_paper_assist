"""Ephemeral RAG store for "Ask the paper": a paper is chunked and embedded
into its own Qdrant collection (see docker-compose.yml — no volume is
mounted, so every collection is wiped on `docker compose down`) lazily, the
first time it's asked about, so analyzing a paper never pays an indexing
cost for papers nobody chats with. Later questions about the same paper
reuse the collection built on the first one.

Qdrant is optional infrastructure, not a hard dependency: every function
here catches its own errors and degrades to "no results" so the caller can
fall back to the old whole-paper behavior when the container isn't running.
"""

import logging
import uuid

import tiktoken
from openai import AsyncOpenAI
from qdrant_client import AsyncQdrantClient, models as qmodels

from .config import get_settings

logger = logging.getLogger(__name__)

_ENCODING = tiktoken.get_encoding("o200k_base")

_qdrant: AsyncQdrantClient | None = None
_openai: AsyncOpenAI | None = None


def _qdrant_client() -> AsyncQdrantClient:
    global _qdrant
    if _qdrant is None:
        _qdrant = AsyncQdrantClient(url=get_settings().qdrant_url)
    return _qdrant


def _openai_client() -> AsyncOpenAI:
    global _openai
    if _openai is None:
        _openai = AsyncOpenAI(api_key=get_settings().openai_api_key)
    return _openai


def _collection_name(paper_id: str) -> str:
    return f"paper_{paper_id}"


def chunk_text(text: str, chunk_tokens: int, overlap_tokens: int) -> list[str]:
    """Sliding token window so a query can match a passage even when it
    straddles a chunk boundary."""
    tokens = _ENCODING.encode(text, disallowed_special=())
    step = max(chunk_tokens - overlap_tokens, 1)
    chunks = []
    for start in range(0, len(tokens), step):
        window = tokens[start : start + chunk_tokens]
        if not window:
            break
        chunks.append(_ENCODING.decode(window))
        if start + chunk_tokens >= len(tokens):
            break
    return chunks


async def _embed(texts: list[str]) -> list[list[float]]:
    settings = get_settings()
    response = await _openai_client().embeddings.create(
        model=settings.embedding_model, input=texts
    )
    return [item.embedding for item in response.data]


async def _build_collection(client: AsyncQdrantClient, collection: str, text: str) -> None:
    """Chunk + embed the paper's full extracted text and upsert it into a
    fresh collection."""
    settings = get_settings()
    chunks = chunk_text(text, settings.rag_chunk_tokens, settings.rag_chunk_overlap_tokens)
    if not chunks:
        return
    vectors = await _embed(chunks)
    await client.recreate_collection(
        collection_name=collection,
        vectors_config=qmodels.VectorParams(
            size=len(vectors[0]), distance=qmodels.Distance.COSINE
        ),
    )
    await client.upsert(
        collection_name=collection,
        points=[
            qmodels.PointStruct(id=uuid.uuid4().hex, vector=vector, payload={"text": chunk})
            for chunk, vector in zip(chunks, vectors)
        ],
    )


async def retrieve_relevant_chunks(paper_id: str, text: str, query: str, top_k: int) -> list[str]:
    """Return the top_k most relevant chunks for query. Indexes the paper
    into Qdrant on the first call for that paper_id (subsequent calls reuse
    the collection); returns [] if that fails or Qdrant is unreachable, so
    the caller can fall back to whole-paper mode."""
    try:
        client = _qdrant_client()
        collection = _collection_name(paper_id)
        if not await client.collection_exists(collection):
            await _build_collection(client, collection, text)
        (query_vector,) = await _embed([query])
        hits = await client.query_points(
            collection_name=collection, query=query_vector, limit=top_k
        )
        return [point.payload["text"] for point in hits.points]
    except Exception:
        logger.warning(
            "Qdrant retrieval failed for paper %s; falling back to "
            "whole-paper mode", paper_id, exc_info=True,
        )
        return []


async def qdrant_available() -> bool:
    try:
        await _qdrant_client().get_collections()
        return True
    except Exception:
        return False


async def delete_paper(paper_id: str) -> None:
    """Drop a paper's collection, e.g. when it's evicted from PAPER_STORE."""
    try:
        await _qdrant_client().delete_collection(_collection_name(paper_id))
    except Exception:
        logger.warning("Failed to delete Qdrant collection for paper %s", paper_id, exc_info=True)
