"""App configuration, loaded from backend/.env (see .env.example)."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    openai_api_key: str = ""
    openai_model: str = "gpt-5.4-mini"

    # Token router: papers under direct_token_budget go to the composer in
    # one call; longer ones are split into chunk_token_size pieces and each
    # condensed down to ~chunk_notes_max_tokens of notes first.
    direct_token_budget: int = 18_000
    chunk_token_size: int = 6_000
    chunk_notes_max_tokens: int = 900

    # OCR is best-effort: it needs the tesseract binary and is capped so a
    # figure-heavy paper can't stall the pipeline.
    ocr_enabled: bool = True
    max_ocr_images: int = 8

    # Upload guardrails applied before any processing.
    max_pdf_mb: int = 25
    max_pdf_pages: int = 80

    # $ per 1M tokens, used only for the cost figures in the logs/UI.
    # Defaults are gpt-4o-mini list prices; set them to match your model.
    input_cost_per_1m: float = 0.15
    output_cost_per_1m: float = 0.60

    # RAG: a paper is chunked and embedded into its own Qdrant collection
    # (see docker-compose.yml — storage there is ephemeral, wiped on
    # `docker compose down`) lazily, the first time it's asked about, so
    # "Ask the paper" can retrieve just the relevant passages instead of
    # stuffing the whole paper into every turn. If Qdrant isn't reachable,
    # chat falls back to the old truncate-whole-paper behavior automatically.
    qdrant_url: str = "http://localhost:6333"
    embedding_model: str = "text-embedding-3-small"
    rag_chunk_tokens: int = 300
    rag_chunk_overlap_tokens: int = 50
    rag_top_k: int = 6


@lru_cache
def get_settings() -> Settings:
    return Settings()
