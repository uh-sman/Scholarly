from dataclasses import dataclass
import httpx
from app.config import settings


@dataclass
class GenerationResult:
    text: str
    model: str
    provider: str
    input_tokens: int = 0
    output_tokens: int = 0


def _fit_vector_dim(vec: list[float], target_dim: int) -> list[float]:
    if len(vec) == target_dim:
        return vec
    if len(vec) > target_dim:
        return vec[:target_dim]
    # Zero-pad only if a smaller local dev embedding model is used against a 1536-dim column
    return vec + [0.0] * (target_dim - len(vec))


async def embed_texts(texts: list[str], *, is_query: bool = False) -> list[list[float]]:
    if not texts:
        return []

    if settings.embed_provider == "ollama":
        vectors: list[list[float]] = []
        async with httpx.AsyncClient(timeout=60.0) as client:
            for item in texts:
                resp = await client.post(
                    f"{settings.ollama_base_url}/api/embeddings",
                    json={"model": settings.ollama_embed_model, "prompt": item},
                )
                resp.raise_for_status()
                raw_vec = resp.json()["embedding"]
                vectors.append(_fit_vector_dim(raw_vec, settings.embedding_dim))
        return vectors

    if not settings.google_api_key:
        raise RuntimeError("GOOGLE_API_KEY is required when embed_provider='google'")

    task_type = "RETRIEVAL_QUERY" if is_query else "RETRIEVAL_DOCUMENT"
    vectors = []
    async with httpx.AsyncClient(timeout=60.0) as client:
        for item in texts:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{settings.google_embed_model}:embedContent?key={settings.google_api_key}"
            )
            payload = {
                "model": f"models/{settings.google_embed_model}",
                "content": {"parts": [{"text": item}]},
                "taskType": task_type,
                "outputDimensionality": settings.embedding_dim,
            }
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            values = resp.json()["embedding"]["values"]
            vectors.append(_fit_vector_dim(values, settings.embedding_dim))
    return vectors


async def generate_reply(
    *,
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.4,
) -> GenerationResult:
    if settings.llm_provider == "ollama":
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                f"{settings.ollama_base_url}/api/chat",
                json={
                    "model": settings.ollama_chat_model,
                    "stream": False,
                    "options": {"temperature": temperature},
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            resp.raise_for_status()
            data = resp.json()
            return GenerationResult(
                text=data["message"]["content"],
                model=settings.ollama_chat_model,
                provider="ollama",
                input_tokens=int(data.get("prompt_eval_count") or 0),
                output_tokens=int(data.get("eval_count") or 0),
            )

    if not settings.google_api_key:
        raise RuntimeError("GOOGLE_API_KEY is required when llm_provider='google'")

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.google_chat_model}:generateContent?key={settings.google_api_key}"
    )
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {"temperature": temperature},
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
        candidates = data.get("candidates") or []
        parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
        text = "".join(p.get("text", "") for p in parts if "text" in p)
        usage = data.get("usageMetadata") or {}
        return GenerationResult(
            text=text,
            model=settings.google_chat_model,
            provider="google",
            input_tokens=int(usage.get("promptTokenCount") or 0),
            output_tokens=int(usage.get("candidatesTokenCount") or 0),
        )