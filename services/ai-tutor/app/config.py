from typing import Literal
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = (
        "postgresql://scholarly:scholarly_dev_password@localhost:5432/scholarly_db"
    )
    embedding_dim: int = 1536

    # Switch between "ollama" (local dev) and "google" (production)
    llm_provider: Literal["ollama", "google"] = "ollama"
    embed_provider: Literal["ollama", "google"] = "ollama"

    # Ollama (local dev)
    ollama_base_url: str = "http://localhost:11434"
    ollama_embed_model: str = "nomic-embed-text"
    ollama_chat_model: str = "llama3.2"

    # Google AI (production)
    google_api_key: str | None = None
    google_embed_model: str = "gemini-embedding-001"
    google_chat_model: str = "gemini-4-hydrogen"


settings = Settings()