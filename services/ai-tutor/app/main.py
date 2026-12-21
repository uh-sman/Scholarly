from contextlib import asynccontextmanager
from fastapi import FastAPI
from app.db import close_pool, init_pool
from app.routes import router as ai_tutor_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_pool()
    yield
    await close_pool()


app = FastAPI(
    title="Scholarly AI Tutor",
    description=(
        "RAG ingestion (`POST /v1/ingest`), live discussion/lecture tutoring "
        "(`POST /v1/chat`), and session summarization (`POST /v1/summarize`) "
        "backed by PostgreSQL + pgvector."
    ),
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
    swagger_ui_parameters={
        "docExpansion": "list",
        "defaultModelsExpandDepth": 1,
        "persistAuthorization": True,
    },
)

app.include_router(ai_tutor_router)


@app.get("/health", tags=["system"])
async def health():
    return {"status": "ok", "service": "ai-tutor"}