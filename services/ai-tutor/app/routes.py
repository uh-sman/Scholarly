import io
import json
import re
from typing import Any, Literal

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from pypdf import PdfReader

from app.chunking import chunk_text
from app.config import settings
from app.db import get_pool
from app.providers import embed_texts, generate_reply

router = APIRouter(prefix="/v1", tags=["ai-tutor"])

StudyMode = Literal[
    "SOCRATIC",
    "FEYNMAN_TEACH_BACK",
    "CONCEPT_DEEP_DIVE",
    "EXAM_DRILL",
]


class IngestRequest(BaseModel):
    source_id: str
    space_id: str
    topic_id: str | None = None
    owner_id: str | None = None
    source_type: str | None = None
    exam: str | None = None
    year: int | None = None
    raw_text: str | None = None
    metadata: dict[str, Any] | None = None
    replace_existing: bool = True


class ChatRequest(BaseModel):
    session_id: str | None = None
    space_id: str
    topic_id: str | None = None
    owner_id: str | None = None
    mode: StudyMode = "SOCRATIC"
    message: str
    history: list[dict[str, str]] = Field(default_factory=list)
    spoken_progress: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description="Fraction (0..1) of previous explanation spoken before interruption",
    )
    interrupted_message: str | None = None
    top_k: int = Field(default=5, ge=1, le=20)


class SummarizeRequest(BaseModel):
    session_id: str | None = None
    space_id: str | None = None
    owner_id: str | None = None
    messages: list[dict[str, str]] = Field(default_factory=list)


class FlashcardGenerateRequest(BaseModel):
    session_id: str | None = None
    source_id: str | None = None
    space_id: str | None = None
    topic_id: str | None = None
    owner_id: str | None = None
    title: str | None = None
    content: str | None = None
    count: int = Field(default=5, ge=1, le=20)


class FlashcardItem(BaseModel):
    front_prompt: str
    back_answer: str


class FlashcardGenerateResponse(BaseModel):
    cards: list[FlashcardItem]
    usage: dict[str, Any]


MODE_INSTRUCTIONS: dict[StudyMode, str] = {
    "SOCRATIC": (
        "Guide the learner using targeted Socratic questions rather than dumping full answers. "
        "Acknowledge what they got right, pinpoint the exact gap, and ask one sharp next question."
    ),
    "FEYNMAN_TEACH_BACK": (
        "The learner is explaining the concept back to you. Evaluate accuracy and clarity in plain terms, "
        "highlight any hand-waving or misconceptions, and ask them to re-explain the weak spot simply."
    ),
    "CONCEPT_DEEP_DIVE": (
        "Deliver a structured, thorough explanation grounded in the provided study chunks. "
        "Include key definitions, mechanisms, edge cases, and a brief check-for-understanding at the end."
    ),
    "EXAM_DRILL": (
        "Act as an exam coach. Test the learner with focused exam-style prompts, grade their reasoning "
        "clearly against marking criteria, and show concise model steps."
    ),
}


def _extract_json_array(raw_text: str) -> list[dict[str, Any]]:
    cleaned = raw_text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()

    normalized = (
        cleaned.replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u2018", "'")
        .replace("\u2019", "'")
    )
    normalized = re.sub(r",\s*([}\]])", r"\1", normalized)

    # 1. Direct parse (supports {"cards": [...]} or [...])
    try:
        parsed = json.loads(normalized, strict=False)
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
        if isinstance(parsed, dict):
            for key in ("cards", "flashcards", "items"):
                value = parsed.get(key)
                if isinstance(value, list):
                    return [item for item in value if isinstance(item, dict)]
    except json.JSONDecodeError:
        pass

    # 2. Balanced [...] scan (handles leading/trailing prose or fences)
    start = normalized.find("[")
    while start != -1:
        depth = 0
        in_string = False
        escape = False
        for i in range(start, len(normalized)):
            ch = normalized[i]
            if escape:
                escape = False
                continue
            if ch == "\\":
                escape = True
                continue
            if ch == '"':
                in_string = not in_string
                continue
            if not in_string:
                if ch == "[":
                    depth += 1
                elif ch == "]":
                    depth -= 1
                    if depth == 0:
                        candidate = normalized[start : i + 1]
                        try:
                            parsed = json.loads(candidate, strict=False)
                            if isinstance(parsed, list):
                                return [item for item in parsed if isinstance(item, dict)]
                        except json.JSONDecodeError:
                            break
        start = normalized.find("[", start + 1)

    raise ValueError(
        f"Could not extract valid flashcard JSON array; tail={cleaned[-300:]!r}"
    )


async def _log_ai_usage(
    conn: Any,
    *,
    owner_id: str | None,
    space_id: str | None,
    operation: str,
    provider: str,
    model: str,
    input_tokens: int,
    output_tokens: int,
) -> None:
    exists = await conn.execute(
        "SELECT to_regclass('public.ai_usage') IS NOT NULL AS present"
    )
    row = await exists.fetchone()
    if not row or not row["present"]:
        return

    resolved_user_id = owner_id
    if not resolved_user_id and space_id:
        src_cur = await conn.execute(
            """
            SELECT uploaded_by
            FROM study_sources
            WHERE space_id = %s AND uploaded_by IS NOT NULL
            LIMIT 1
            """,
            (space_id,),
        )
        src_row = await src_cur.fetchone()
        if src_row and src_row["uploaded_by"]:
            resolved_user_id = str(src_row["uploaded_by"])

    if not resolved_user_id:
        usr_cur = await conn.execute("SELECT id FROM users LIMIT 1")
        usr_row = await usr_cur.fetchone()
        if usr_row and usr_row["id"]:
            resolved_user_id = str(usr_row["id"])

    if not resolved_user_id:
        return

    await conn.execute(
        """
        INSERT INTO ai_usage (
            user_id, service, model, prompt_tokens, completion_tokens, cost_usd, cost_naira
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        """,
        (
            resolved_user_id,
            f"ai-tutor:{operation}",
            model,
            input_tokens,
            output_tokens,
            0.0,
            0.0,
        ),
    )


def _extract_uploaded_text(filename: str, content_type: str | None, data: bytes) -> str:
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    lower_name = (filename or "").lower()
    is_pdf = lower_name.endswith(".pdf") or (content_type or "").lower() == "application/pdf"

    if is_pdf:
        try:
            reader = PdfReader(io.BytesIO(data))
            pages: list[str] = []
            for idx, page in enumerate(reader.pages, start=1):
                extracted = (page.extract_text() or "").strip()
                if extracted:
                    pages.append(f"[Page {idx}]\n{extracted}")
            text = "\n\n".join(pages).strip()
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Failed to extract text from PDF: {exc}",
            ) from exc

        if not text:
            raise HTTPException(
                status_code=400,
                detail="PDF contained no extractable text (it may be scanned/image-only)",
            )
        return text

    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("latin-1", errors="replace")

    if not text.strip():
        raise HTTPException(status_code=400, detail="Uploaded file contained no text")

    return text.strip()


@router.post("/ingest/upload")
async def ingest_uploaded_file(
    file: UploadFile = File(...),
    source_id: str = Form(...),
    space_id: str = Form(...),
    topic_id: str | None = Form(default=None),
    owner_id: str | None = Form(default=None),
    source_type: str | None = Form(default="PDF"),
    exam: str | None = Form(default=None),
    year: int | None = Form(default=None),
    replace_existing: bool = Form(default=True),
) -> dict[str, Any]:
    raw_bytes = await file.read()
    extracted_text = _extract_uploaded_text(
        filename=file.filename or "upload",
        content_type=file.content_type,
        data=raw_bytes,
    )

    pool = get_pool()
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT id, space_id, uploaded_by, source_type FROM study_sources WHERE id = %s",
            (source_id,),
        )
        source = await cur.fetchone()
        if not source:
            raise HTTPException(status_code=404, detail="study_source not found")

        await conn.execute(
            """
            UPDATE study_sources
            SET raw_text = %s, status = 'PROCESSING'
            WHERE id = %s
            """,
            (extracted_text, source_id),
        )

    req = IngestRequest(
        source_id=source_id,
        space_id=space_id or str(source["space_id"]),
        topic_id=topic_id or None,
        owner_id=owner_id or (str(source["uploaded_by"]) if source["uploaded_by"] else None),
        source_type=source_type or source["source_type"] or "PDF",
        exam=exam,
        year=year,
        raw_text=extracted_text,
        metadata={"filename": file.filename, "contentType": file.content_type},
        replace_existing=replace_existing,
    )
    ingest_result = await ingest_source(req)
    return {
        **ingest_result,
        "filename": file.filename,
        "extracted_chars": len(extracted_text),
    }


@router.post("/ingest")
async def ingest_source(req: IngestRequest) -> dict[str, Any]:
    pool = get_pool()
    async with pool.connection() as conn:
        async with conn.transaction():
            cur = await conn.execute(
                """
                SELECT id, space_id, uploaded_by, source_type, raw_text, status
                FROM study_sources
                WHERE id = %s
                """,
                (req.source_id,),
            )
            source = await cur.fetchone()
            if not source:
                raise HTTPException(status_code=404, detail="study_source not found")

            text_to_ingest = req.raw_text if req.raw_text is not None else (source["raw_text"] or "")
            if not text_to_ingest.strip():
                raise HTTPException(
                    status_code=400,
                    detail="No text available to ingest (provide raw_text or populate study_sources.raw_text)",
                )

            await conn.execute(
                "UPDATE study_sources SET status = 'PROCESSING' WHERE id = %s",
                (req.source_id,),
            )

            try:
                chunks = chunk_text(text_to_ingest, base_metadata=req.metadata)
                embeddings = await embed_texts(
                    [c["content"] for c in chunks], is_query=False
                )

                if req.replace_existing:
                    await conn.execute(
                        "DELETE FROM content_chunks WHERE source_id = %s",
                        (req.source_id,),
                    )

                effective_space_id = req.space_id or str(source["space_id"])
                effective_owner_id = (
                    req.owner_id
                    if req.owner_id is not None
                    else (str(source["uploaded_by"]) if source["uploaded_by"] else None)
                )
                effective_source_type = req.source_type or source["source_type"]

                for chunk, emb in zip(chunks, embeddings, strict=True):
                    await conn.execute(
                        """
                        INSERT INTO content_chunks (
                            space_id, source_id, topic_id, owner_id,
                            source_type, exam, year, content, embedding, metadata
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                        """,
                        (
                            effective_space_id,
                            req.source_id,
                            req.topic_id,
                            effective_owner_id,
                            effective_source_type,
                            req.exam,
                            req.year,
                            chunk["content"],
                            emb,
                            json.dumps(chunk["metadata"]),
                        ),
                    )

                await conn.execute(
                    "UPDATE study_sources SET status = 'READY' WHERE id = %s",
                    (req.source_id,),
                )
            except Exception as exc:
                async with pool.connection() as err_conn:
                    await err_conn.execute(
                        "UPDATE study_sources SET status = 'FAILED' WHERE id = %s",
                        (req.source_id,),
                    )
                raise HTTPException(status_code=500, detail=f"Ingestion failed: {exc}") from exc

    return {
        "source_id": req.source_id,
        "status": "READY",
        "chunks_ingested": len(chunks),
        "embedding_dim": settings.embedding_dim,
        "provider": settings.embed_provider,
    }


@router.post("/chat")
async def chat_turn(req: ChatRequest) -> dict[str, Any]:
    [query_vec] = await embed_texts([req.message], is_query=True)
    vec_literal = "[" + ",".join(str(x) for x in query_vec) + "]"

    pool = get_pool()
    async with pool.connection() as conn:
        sql = """
            SELECT
                id,
                source_id,
                topic_id,
                content,
                metadata,
                1 - (embedding <=> %s::vector) AS similarity
            FROM content_chunks
            WHERE space_id = %s
              AND embedding IS NOT NULL
              AND (owner_id IS NULL OR owner_id = %s)
        """
        params: list[Any] = [vec_literal, req.space_id, req.owner_id]

        if req.topic_id:
            sql += " AND (topic_id = %s OR topic_id IS NULL)"
            params.append(req.topic_id)

        sql += " ORDER BY embedding <=> %s::vector LIMIT %s"
        params.extend([vec_literal, req.top_k])

        cur = await conn.execute(sql, params)
        rows = await cur.fetchall()

        context_blocks = []
        citations = []
        for idx, r in enumerate(rows, start=1):
            meta = r["metadata"] if isinstance(r["metadata"], dict) else {}
            sec = meta.get("section") or meta.get("pageNumber") or f"chunk-{idx}"
            context_blocks.append(f"[{idx}] ({sec}) {r['content']}")
            citations.append(
                {
                    "index": idx,
                    "chunk_id": str(r["id"]),
                    "source_id": str(r["source_id"]) if r["source_id"] else None,
                    "similarity": round(float(r["similarity"] or 0.0), 4),
                    "metadata": meta,
                }
            )

        history_text = "\n".join(
            f"{m.get('role', 'user').upper()}: {m.get('content', '')}"
            for m in req.history[-10:]
        )

        interruption_note = ""
        if req.spoken_progress is not None or req.interrupted_message:
            pct = int(round((req.spoken_progress or 0.0) * 100))
            interruption_note = (
                f"\n[INTERRUPTION CONTEXT]\n"
                f"The learner interrupted the previous explanation after ~{pct}% was spoken.\n"
                f"Interrupted text: {req.interrupted_message or '(not provided)'}\n"
                f"Address their interruption directly first, then smoothly bridge or ask how they want to proceed.\n"
            )

        system_prompt = (
            "You are Scholarly's AI tutor in a live discussion/lecture session.\n"
            f"Active mode: {req.mode}.\n"
            f"{MODE_INSTRUCTIONS[req.mode]}\n"
            "Ground factual claims in the provided study context when relevant; if context doesn't cover something, say so clearly."
        )

        user_prompt = (
            f"Study Context:\n"
            f"{chr(10).join(context_blocks) if context_blocks else '(No matching chunks retrieved yet.)'}\n"
            f"{interruption_note}\n"
            f"Recent Conversation:\n"
            f"{history_text if history_text else '(Start of session)'}\n\n"
            f"Learner Turn:\n{req.message}"
        )

        gen = await generate_reply(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            temperature=0.3 if req.mode == "EXAM_DRILL" else 0.5,
        )

        await _log_ai_usage(
            conn,
            owner_id=req.owner_id,
            space_id=req.space_id,
            operation="chat",
            provider=gen.provider,
            model=gen.model,
            input_tokens=gen.input_tokens,
            output_tokens=gen.output_tokens,
        )

    return {
        "session_id": req.session_id,
        "mode": req.mode,
        "reply": gen.text,
        "citations": citations,
        "usage": {
            "provider": gen.provider,
            "model": gen.model,
            "input_tokens": gen.input_tokens,
            "output_tokens": gen.output_tokens,
        },
    }


@router.post("/summarize")
async def summarize_session(req: SummarizeRequest) -> dict[str, Any]:
    pool = get_pool()
    messages = list(req.messages)

    async with pool.connection() as conn:
        if not messages and req.session_id:
            cur = await conn.execute(
                """
                SELECT role, content
                FROM tutor_messages
                WHERE session_id = %s
                ORDER BY created_at ASC
                """,
                (req.session_id,),
            )
            db_rows = await cur.fetchall()
            messages = [{"role": r["role"], "content": r["content"]} for r in db_rows]

        if not messages:
            raise HTTPException(status_code=400, detail="No messages provided or found for session")

        transcript = "\n".join(
            f"{m.get('role', 'user').upper()}: {m.get('content', '')}" for m in messages
        )

        gen = await generate_reply(
            system_prompt=(
                "Summarize this tutoring session concisely for revision. "
                "Include: 1) Key Concepts Covered, 2) Misconceptions / Gaps Spotted, and 3) Next Review Actions."
            ),
            user_prompt=f"Session Transcript:\n{transcript}",
            temperature=0.3,
        )

        await _log_ai_usage(
            conn,
            owner_id=req.owner_id,
            space_id=req.space_id,
            operation="summarize",
            provider=gen.provider,
            model=gen.model,
            input_tokens=gen.input_tokens,
            output_tokens=gen.output_tokens,
        )

    return {
        "session_id": req.session_id,
        "summary": gen.text,
        "message_count": len(messages),
        "usage": {
            "provider": gen.provider,
            "model": gen.model,
            "input_tokens": gen.input_tokens,
            "output_tokens": gen.output_tokens,
        },
    }


@router.post("/flashcards/generate", response_model=FlashcardGenerateResponse)
async def generate_flashcards(req: FlashcardGenerateRequest) -> FlashcardGenerateResponse:
    content_text = (req.content or "").strip()
    resolved_title = (req.title or "").strip()
    resolved_space_id = req.space_id
    resolved_owner_id = req.owner_id

    pool = get_pool()
    async with pool.connection() as conn:
        if not content_text and req.session_id:
            sess_cur = await conn.execute(
                """
                SELECT title, space_id, user_id
                FROM tutor_sessions
                WHERE id = %s
                """,
                (req.session_id,),
            )
            sess_row = await sess_cur.fetchone()
            if sess_row:
                resolved_title = resolved_title or (sess_row["title"] or "Tutor Session")
                resolved_space_id = resolved_space_id or (
                    str(sess_row["space_id"]) if sess_row["space_id"] else None
                )
                resolved_owner_id = resolved_owner_id or (
                    str(sess_row["user_id"]) if sess_row["user_id"] else None
                )

            msg_cur = await conn.execute(
                """
                SELECT role, content
                FROM tutor_messages
                WHERE session_id = %s
                ORDER BY created_at ASC
                """,
                (req.session_id,),
            )
            msg_rows = await msg_cur.fetchall()
            content_text = "\n".join(
                f"{r['role'].upper()}: {r['content']}" for r in msg_rows
            ).strip()

        if not content_text and req.source_id:
            src_cur = await conn.execute(
                """
                SELECT title, raw_text, space_id, uploaded_by
                FROM study_sources
                WHERE id = %s
                """,
                (req.source_id,),
            )
            src_row = await src_cur.fetchone()
            if src_row:
                resolved_title = resolved_title or (src_row["title"] or "Study Source")
                resolved_space_id = resolved_space_id or (
                    str(src_row["space_id"]) if src_row["space_id"] else None
                )
                resolved_owner_id = resolved_owner_id or (
                    str(src_row["uploaded_by"]) if src_row["uploaded_by"] else None
                )
                content_text = (src_row["raw_text"] or "").strip()

        if not content_text:
            raise HTTPException(
                status_code=400,
                detail="No content available to generate flashcards",
            )

        system_prompt = (
            "You create high-yield active-recall flashcards for spaced repetition (SM-2). "
            "Return ONLY a valid JSON object matching: "
            '{"cards": [{"front_prompt": "...", "back_answer": "..."}]}. '
            "Each front_prompt must ask a focused, self-contained question or prompt that tests understanding. "
            "Each back_answer must be accurate, direct, and concise. Do not include markdown fences or extra commentary."
        )

        user_prompt = (
            f"Generate up to {req.count} flashcards from '{resolved_title or 'Study Material'}'.\n\n"
            f"Material:\n{content_text[:8000]}"
        )

        gen = await generate_reply(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            temperature=0.3,
        )

        try:
            raw_cards = _extract_json_array(gen.text)
        except Exception:
            retry_gen = await generate_reply(
                system_prompt=(
                    system_prompt
                    + " CRITICAL: Output ONLY raw JSON with no markdown fences or extra text."
                ),
                user_prompt=user_prompt,
                temperature=0.1,
            )
            gen = retry_gen
            try:
                raw_cards = _extract_json_array(gen.text)
            except Exception as exc:
                raise HTTPException(
                    status_code=502,
                    detail=f"Failed to parse flashcard JSON from model: {exc}",
                ) from exc

        cards: list[FlashcardItem] = []
        for item in raw_cards:
            if not isinstance(item, dict):
                continue
            front = str(item.get("front_prompt") or "").strip()
            back = str(item.get("back_answer") or "").strip()
            if len(front) >= 2 and len(back) >= 1:
                cards.append(FlashcardItem(front_prompt=front, back_answer=back))
            if len(cards) >= req.count:
                break

        if not cards:
            raise HTTPException(
                status_code=502,
                detail="Model returned zero valid flashcards",
            )

        await _log_ai_usage(
            conn,
            owner_id=resolved_owner_id,
            space_id=resolved_space_id,
            operation="flashcards",
            provider=gen.provider,
            model=gen.model,
            input_tokens=gen.input_tokens,
            output_tokens=gen.output_tokens,
        )

    return FlashcardGenerateResponse(
        cards=cards,
        usage={
            "provider": gen.provider,
            "model": gen.model,
            "input_tokens": gen.input_tokens,
            "output_tokens": gen.output_tokens,
        },
    )