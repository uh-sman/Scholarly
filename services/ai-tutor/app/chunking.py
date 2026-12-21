from typing import Any


def chunk_text(
    text: str,
    *,
    chunk_size: int = 900,
    overlap: int = 150,
    base_metadata: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    cleaned = "\n".join(line.strip() for line in text.splitlines()).strip()
    if not cleaned:
        return []

    paragraphs = [p.strip() for p in cleaned.split("\n\n") if p.strip()]
    chunks: list[dict[str, Any]] = []
    current = ""
    index = 0

    for para in paragraphs:
        candidate = f"{current}\n\n{para}".strip() if current else para
        if len(candidate) <= chunk_size:
            current = candidate
            continue

        if current:
            chunks.append(
                {
                    "chunk_index": index,
                    "content": current,
                    "metadata": {**(base_metadata or {}), "chunkIndex": index},
                }
            )
            index += 1
            tail = current[-overlap:] if overlap > 0 and len(current) > overlap else ""
            current = f"{tail}\n\n{para}".strip() if tail else para
        else:
            # Single paragraph larger than chunk_size: slice cleanly
            start = 0
            step = max(1, chunk_size - overlap)
            while start < len(para):
                piece = para[start : start + chunk_size].strip()
                if piece:
                    chunks.append(
                        {
                            "chunk_index": index,
                            "content": piece,
                            "metadata": {**(base_metadata or {}), "chunkIndex": index},
                        }
                    )
                    index += 1
                start += step
            current = ""

    if current:
        chunks.append(
            {
                "chunk_index": index,
                "content": current,
                "metadata": {**(base_metadata or {}), "chunkIndex": index},
            }
        )

    return chunks