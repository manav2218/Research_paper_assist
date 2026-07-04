"""Document ingestion: fetch PDFs from a URL or upload, extract text with
PyMuPDF, and fall back to Tesseract OCR only where it is actually needed
(scanned pages and embedded figure images) to keep the pipeline fast."""

import io
import logging
import re
import shutil
from dataclasses import dataclass, field

import fitz  # PyMuPDF
import httpx

from .config import get_settings

logger = logging.getLogger(__name__)

ARXIV_ABS_RE = re.compile(r"arxiv\.org/(?:abs|html)/(?P<id>[\w.\-/]+?)(?:v\d+)?/?$", re.I)
PMC_ARTICLE_RE = re.compile(r"ncbi\.nlm\.nih\.gov/pmc/articles/(?P<id>PMC\d+)", re.I)

# A page with fewer characters than this is treated as scanned -> OCR it.
SCANNED_PAGE_CHAR_THRESHOLD = 40
# Ignore tiny decorative images; only OCR figures of a meaningful size.
MIN_FIGURE_PIXELS = 180 * 180


class IngestionError(Exception):
    """User-facing ingestion failure (bad URL, not a PDF, too large...)."""


@dataclass
class ExtractedDocument:
    text: str
    page_count: int
    ocr_pages: int = 0
    figure_snippets: list[str] = field(default_factory=list)
    title_guess: str = ""


def tesseract_available() -> bool:
    return shutil.which("tesseract") is not None


def normalize_paper_url(url: str) -> str:
    """Rewrite common landing-page URLs (arXiv abstract pages, PubMed Central
    article pages) to their direct-PDF equivalents."""
    url = url.strip()
    m = ARXIV_ABS_RE.search(url)
    if m:
        return f"https://arxiv.org/pdf/{m.group('id')}"
    m = PMC_ARTICLE_RE.search(url)
    if m:
        return f"https://www.ncbi.nlm.nih.gov/pmc/articles/{m.group('id')}/pdf/"
    return url


async def fetch_pdf(url: str) -> bytes:
    settings = get_settings()
    target = normalize_paper_url(url)
    if not target.lower().startswith(("http://", "https://")):
        raise IngestionError("Please provide an http(s) link to a paper.")

    headers = {"User-Agent": "PlainPaper/1.0 (research paper simplifier)"}
    async with httpx.AsyncClient(follow_redirects=True, timeout=60) as client:
        try:
            resp = await client.get(target, headers=headers)
            resp.raise_for_status()
        except httpx.HTTPError as exc:
            raise IngestionError(f"Could not download the paper: {exc}") from exc

    data = resp.content
    if len(data) > settings.max_pdf_mb * 1024 * 1024:
        raise IngestionError(f"The PDF is larger than {settings.max_pdf_mb} MB.")
    if not data.startswith(b"%PDF"):
        content_type = resp.headers.get("content-type", "")
        raise IngestionError(
            "That link did not return a PDF "
            f"(got {content_type or 'unknown content'}). "
            "Try the direct PDF link for the paper."
        )
    return data


def _ocr_image(png_bytes: bytes) -> str:
    from PIL import Image
    import pytesseract

    try:
        with Image.open(io.BytesIO(png_bytes)) as img:
            return pytesseract.image_to_string(img).strip()
    except Exception as exc:  # OCR is best-effort; never fail the pipeline.
        logger.warning("OCR failed on an image: %s", exc)
        return ""


def _ocr_page(page: "fitz.Page") -> str:
    pix = page.get_pixmap(dpi=200)
    return _ocr_image(pix.tobytes("png"))


def _collect_figure_snippets(doc: "fitz.Document", limit: int) -> list[str]:
    """OCR the larger embedded images (figures / charts) so the LLM gets a
    hint of axis labels, legends, and numbers it could not otherwise see."""
    snippets: list[str] = []
    seen_xrefs: set[int] = set()
    for page_index, page in enumerate(doc):
        if len(snippets) >= limit:
            break
        for info in page.get_images(full=True):
            xref = info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            try:
                pix = fitz.Pixmap(doc, xref)
                if pix.width * pix.height < MIN_FIGURE_PIXELS:
                    continue
                if pix.n - pix.alpha > 3:  # convert CMYK etc. to RGB
                    pix = fitz.Pixmap(fitz.csRGB, pix)
                text = _ocr_image(pix.tobytes("png"))
            except Exception as exc:
                logger.warning("Skipping figure on page %d: %s", page_index + 1, exc)
                continue
            text = re.sub(r"\s+", " ", text).strip()
            if len(text) >= 30:  # skip pure-graphics images with no readable text
                snippets.append(f"(page {page_index + 1}) {text[:600]}")
            if len(snippets) >= limit:
                break
    return snippets


def strip_references(text: str) -> str:
    """Drop the bibliography — it is the least useful, most token-hungry part.
    Only cut when the heading appears in the last 40% of the document."""
    pattern = re.compile(r"\n\s*(references|bibliography|works cited)\s*\n", re.I)
    matches = list(pattern.finditer(text))
    if matches:
        cut = matches[-1].start()
        if cut > len(text) * 0.6:
            return text[:cut]
    return text


def clean_text(text: str) -> str:
    text = text.replace("\x00", "")
    text = re.sub(r"-\n(?=[a-z])", "", text)  # de-hyphenate line breaks
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_document(pdf_bytes: bytes) -> ExtractedDocument:
    settings = get_settings()
    try:
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise IngestionError("This file could not be opened as a PDF.") from exc

    with doc:
        if doc.page_count > settings.max_pdf_pages:
            raise IngestionError(
                f"The paper has {doc.page_count} pages; the limit is "
                f"{settings.max_pdf_pages}."
            )

        ocr_ok = settings.ocr_enabled and tesseract_available()
        pages: list[str] = []
        ocr_pages = 0
        for page in doc:
            page_text = page.get_text("text").strip()
            if len(page_text) < SCANNED_PAGE_CHAR_THRESHOLD and ocr_ok:
                ocr_text = _ocr_page(page)
                if len(ocr_text) > len(page_text):
                    page_text = ocr_text
                    ocr_pages += 1
            pages.append(page_text)

        figure_snippets: list[str] = []
        if ocr_ok and settings.max_ocr_images > 0:
            figure_snippets = _collect_figure_snippets(doc, settings.max_ocr_images)

        title_guess = (doc.metadata.get("title") or "").strip()
        page_count = doc.page_count

    text = clean_text(strip_references("\n\n".join(pages)))
    if not title_guess:
        for line in text.splitlines():
            line = line.strip()
            if 15 <= len(line) <= 200:
                title_guess = line
                break

    if len(text) < 500:
        hint = (
            " Install Tesseract (brew install tesseract) to enable OCR for scanned PDFs."
            if not tesseract_available()
            else ""
        )
        raise IngestionError(
            "Almost no text could be extracted from this PDF." + hint
        )

    return ExtractedDocument(
        text=text,
        page_count=page_count,
        ocr_pages=ocr_pages,
        figure_snippets=figure_snippets,
        title_guess=title_guess,
    )
