from pydantic_settings import BaseSettings, SettingsConfigDict
from dotenv import load_dotenv


# Settings come from environment variables or a local .env file.
# Copy .env.example to .env and fill in your keys.
load_dotenv()


class Settings(BaseSettings):
    app_name: str = "VeriL API"
    app_env: str = "dev"
    app_port: int = 8001

    # --- LLM provider (gemini | groq | openai | ollama) ---
    llm_provider: str = ""          # empty -> "ollama" without a key, "gemini" with one
    llm_api_key: str = ""
    llm_model: str = ""             # empty -> provider default
    llm_base_url: str = ""          # optional override of the provider endpoint
    llm_fallback_models: str = ""   # comma list tried when the main model is overloaded/retired
    # Optional backup provider used when every model of the main provider fails
    llm_backup_provider: str = ""   # e.g. groq
    llm_backup_api_key: str = ""
    llm_backup_model: str = ""      # empty -> provider default
    request_timeout_seconds: int = 40

    # Legacy Ollama settings (still honoured when LLM_PROVIDER=ollama)
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3:8b"

    # --- Storage ---
    database_url: str = "sqlite:///./veril.db"   # Postgres in production, e.g. Neon
    store_traces: bool = True                      # save every evaluation (PII-masked) for history/stats
    daily_check_limit: int = 200                   # checks per user per day (protects the free LLM quota)

    # --- Fact-check sources ---
    google_fact_api_key: str = ""
    # Live web search for recent / news claims. Tavily (free: 1,000 searches a month, https://tavily.com) if a key
    # is set; the free Google News search feed (no key) is always used as well / as the fallback.
    tavily_api_key: str = ""
    news_search: bool = True
    # NOT USED (kept for reference): NewsAPI and Mediastack were evidence sources in the old
    # hackathon version. Removed in the Phase 2 rebuild because a news headline that mentions a
    # topic doesn't confirm or deny a specific claim, the free plans are tightly rate-limited
    # (NewsAPI's free plan only works from localhost), and the extra calls slowed every check.
    # Evidence now comes from Wikipedia (no key) and Google Fact Check. Values in .env are ignored.
    # news_api_key: str = ""
    # mediastack_api_key: str = ""
    # max_news_articles: int = 3
    fact_check_timeout_seconds: int = 12
    fact_check_cache_ttl_seconds: int = 600
    max_fact_claims: int = 5
    max_fact_sources_per_claim: int = 4
    evidence_contact: str = "https://github.com"   # contact URL sent to Wikipedia in the User-Agent

    # --- Security / sign-in ---
    cors_origins: str = ""            # comma list of allowed dashboard origins in production, e.g. https://veril.vercel.app
    google_client_id: str = ""        # OAuth client ID (Web) from Google Cloud Console; empty = Google sign-in off
    token_idle_days: int = 30         # signed-in devices unused this long must sign in again (guests never expire)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
