# PlainPaper 📄 — Research papers in plain English

Upload any research paper (a PDF, an arXiv link, or a PubMed Central link)
and an LLM agent breaks it down into a clean, plain-language Markdown
explainer you can read in minutes and export to PDF.

**Stack:** React (Vite) · FastAPI · LangGraph · OpenAI · Qdrant · Tesseract OCR · PyMuPDF

## How the agent works

```
 PDF / URL
    │
    ▼
┌─────────┐   PyMuPDF text extraction. Pages with almost no text are
│ Ingest  │   treated as scanned and OCR'd with Tesseract; larger embedded
└────┬────┘   figure images are OCR'd too so charts aren't lost.
     ▼
┌───────────┐  Heuristics + one tiny LLM call on the document opening:
│ Guardrails│  rejects non-papers (invoices, resumes…) and unsafe content
└────┬──────┘  BEFORE any expensive processing.
     ▼
┌─────────┐   Token-budget router. Papers under ~18k tokens go straight
│ Prepare │   through (zero extra calls). Longer papers are split on
└────┬────┘   paragraph boundaries and condensed chunk-by-chunk IN PARALLEL
     ▼        into dense notes. References are stripped during ingest.
┌─────────┐   One call writes the final Markdown, in one of two modes:
│ Compose │   • fixed — the same predetermined outline every time
└─────────┘   • dynamic — the LLM designs headings to fit the paper's
              domain, complexity, and length
```

Token-efficiency choices: references/bibliography stripped before anything
hits the model, guardrail call sees only the first ~4k characters, short
papers skip condensation entirely, figure OCR snippets are capped, and the
whole thing is 1 LLM call for short papers / N+2 small calls for long ones.

## Setup

### 1. Backend

```bash
cd backend
python3 -m venv .venv            # already created if Claude set this up
.venv/bin/pip install -r requirements.txt
cp .env.example .env             # then put your OPENAI_API_KEY in .env
.venv/bin/uvicorn app.main:app --reload --port 8000
```

> **Model note:** `.env` defaults to `OPENAI_MODEL=gpt-5.4-mini` as
> requested. If that model id isn't available on your account, change it to
> any chat model you have access to (e.g. `gpt-4o-mini`) — it's just a
> string passed through.

### 2. OCR (optional but recommended)

```bash
brew install tesseract
```

Without it the app still works for normal digital PDFs; scanned pages and
figure text are simply skipped.

### 3. Qdrant (optional, powers retrieval-grounded "Ask the paper")

```bash
docker compose up -d
```

The first time you ask a question about a paper, it's chunked and embedded
(OpenAI `text-embedding-3-small`) into its own Qdrant collection, so that
question and later ones retrieve just the relevant passages instead of
stuffing the whole paper into every turn — papers nobody chats with are
never indexed. Storage is **ephemeral by design** — no volume is mounted,
so `docker compose down` deletes every collection and chunk. Without Qdrant
running, chat automatically falls back to truncating the whole paper, as
before.

### 4. Frontend

```bash
cd frontend
npm install
npm run dev        # opens on http://localhost:5173, proxies /api → :8000
```

## Using it

1. Open http://localhost:5173.
2. Drop in a PDF, or paste a link — arXiv abstract pages
   (`arxiv.org/abs/...`) and PMC article pages are rewritten to their PDF
   automatically; any direct PDF URL works too.
3. Pick an outline mode: **Classic** (same trusted structure every time) or
   **Adaptive** (the LLM invents the best structure for this paper).
4. Watch the pipeline stages stream live, then read the explainer.
5. **Export to PDF** (opens the browser's print-to-PDF with book-style
   typography) or **Copy Markdown**.

## API

- `POST /api/analyze/upload` — multipart `file` + `mode` (`fixed|dynamic`).
- `POST /api/analyze/url` — JSON `{ "url": "...", "mode": "fixed" }`.
- Both stream newline-delimited JSON: `progress` events, then one
  `result` (with `markdown` + `meta`) or `error`.
- `GET /api/health` — reports model, key presence, OCR, and Qdrant availability.

## Configuration

Everything lives in `backend/.env` (see `.env.example`): model id, token
budgets for the direct-vs-condense router, chunk sizes, OCR limits, upload
limits, and the RAG/Qdrant settings.
