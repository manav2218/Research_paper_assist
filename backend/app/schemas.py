"""Request/response models shared by the API endpoints."""

from typing import Literal, Optional

from pydantic import BaseModel

# The UI toggle: "fixed" = predetermined outline, "dynamic" = the LLM
# designs headings to fit the paper.
OutlineMode = Literal["fixed", "dynamic"]


class AnalyzeUrlRequest(BaseModel):
    url: str
    mode: OutlineMode = "fixed"


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    """One 'Ask the paper' question; history is the prior turns so the
    stateless backend can keep the conversation coherent."""

    paper_id: str
    question: str
    history: list[ChatTurn] = []


class ProgressEvent(BaseModel):
    """One line of the NDJSON stream returned by the analyze endpoints."""

    type: Literal["progress", "delta", "result", "done", "error"]
    stage: Optional[str] = None
    message: Optional[str] = None
    markdown: Optional[str] = None
    meta: Optional[dict] = None
