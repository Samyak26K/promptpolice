"""Provider-agnostic LLM client.

Gemini, Groq, OpenAI and Ollama all expose an OpenAI-compatible
`/chat/completions` endpoint, so one client covers every provider.
Switch providers by changing LLM_PROVIDER / LLM_API_KEY / LLM_MODEL in .env.
"""

from __future__ import annotations

import asyncio
import contextvars
import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import settings
from app.core.errors import AppError

logger = logging.getLogger("veril.llm")


@dataclass(frozen=True)
class ProviderPreset:
    base_url: str
    default_model: str
    needs_key: bool
    key_url: str
    fallback_models: tuple[str, ...] = ()


PROVIDERS: dict[str, ProviderPreset] = {
    "gemini": ProviderPreset(
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        # 2026-11-30: gemini-2.5-flash is retired for new keys; 3.7/3.8-flash often
        # return 503 "high demand" on the free tier. flash-lite answers in ~1.5s.
        default_model="gemini-3.5-flash-lite",
        needs_key=True,
        key_url="https://aistudio.google.com/apikey",
        fallback_models=("gemini-3.1-flash-lite", "gemini-3.5-flash"),
    ),
    "groq": ProviderPreset(
        base_url="https://api.groq.com/openai/v1",
        # 2026-11-30: llama-3.3-70b-versatile / llama-3.1-8b-instant are gone; these answer in ~0.5-1.2s.
        default_model="openai/gpt-oss-120b",
        needs_key=True,
        key_url="https://console.groq.com/keys",
        fallback_models=("qwen/qwen3.8-27b", "openai/gpt-oss-20b"),
    ),
    "openai": ProviderPreset(
        base_url="https://api.openai.com/v1",
        default_model="gpt-4o-mini",
        needs_key=True,
        key_url="https://platform.openai.com/api-keys",
    ),
    "ollama": ProviderPreset(
        base_url="http://localhost:11434/v1",
        default_model="llama3:8b",
        needs_key=False,
        key_url="",
    ),
}

# Error codes every detector treats as "LLM not usable right now -> fall back".
LLM_ERROR_CODES = {
    "LLM_UNAVAILABLE",
    "LLM_TIMEOUT",
    "LLM_BAD_JSON",
    "LLM_BAD_PAYLOAD",
    "LLM_MODEL_MISSING",
    "LLM_AUTH",
    "LLM_RATE_LIMITED",
    "LLM_NOT_CONFIGURED",
}

# Per-request record of which provider/model answered each LLM call.
# The pipeline sets a fresh list per request and reads it back for `meta`.
llm_usage: contextvars.ContextVar[list[dict[str, Any]] | None] = contextvars.ContextVar("llm_usage", default=None)

_JSON_BLOCK = re.compile(r"\{.*\}", re.DOTALL)
_STATUS_TTL_SECONDS = 60


_FALLTHROUGH_CODES = {
    "LLM_MODEL_MISSING", "LLM_RATE_LIMITED", "LLM_UNAVAILABLE", "LLM_TIMEOUT",
    "LLM_BAD_JSON", "LLM_BAD_PAYLOAD", "LLM_AUTH", "LLM_NOT_CONFIGURED",
}


class LLMClient:
    def __init__(
        self,
        provider: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        fallback_models: list[str] | None = None,
        with_backup: bool = True,
    ) -> None:
        primary = provider is None
        if primary:
            provider = (settings.llm_provider or "").strip().lower()
            api_key = settings.llm_api_key
            model = settings.llm_model
            if not provider:
                provider = "ollama" if not api_key else "gemini"
        provider = provider.strip().lower()
        if provider not in PROVIDERS:
            raise ValueError(f"Unknown LLM provider '{provider}'. Use one of: {', '.join(PROVIDERS)}")

        preset = PROVIDERS[provider]
        self.provider = provider
        self.preset = preset

        override_url = settings.llm_base_url if primary else ""
        if provider == "ollama":
            # Backwards compatible with the old OLLAMA_* settings.
            base = override_url or settings.ollama_base_url.rstrip("/") + "/v1"
            model = model or settings.ollama_model or preset.default_model
        else:
            base = override_url or preset.base_url
            model = model or preset.default_model

        self.base_url = base.rstrip("/")
        self.model = model
        if fallback_models is None:
            configured = settings.llm_fallback_models if primary else ""
            fallback_models = [m.strip() for m in configured.split(",") if m.strip()] or list(preset.fallback_models)
        self.fallback_models = [m for m in fallback_models if m != model]
        self.api_key = api_key or ""

        # Optional second provider (e.g. Groq) used when every model of this one fails.
        self.backup: LLMClient | None = None
        backup_provider = settings.llm_backup_provider.strip().lower()
        if primary and with_backup and backup_provider and backup_provider != provider:
            self.backup = LLMClient(
                provider=backup_provider,
                api_key=settings.llm_backup_api_key,
                model=settings.llm_backup_model,
                with_backup=False,
            )
        self.timeout = settings.request_timeout_seconds
        self.max_retries = 1  # per model; fallback models give further chances
        self._status_cache: tuple[float, dict[str, Any]] | None = None
        # Outcome of the most recent real generation call (shown in /health).
        self.last_call: dict[str, Any] | None = None

    # ------------------------------------------------------------------ status
    @property
    def configured(self) -> bool:
        return bool(self.api_key) or not self.preset.needs_key

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    async def get_status(self, force: bool = False) -> dict[str, Any]:
        """Cheap reachability check (lists models; does not spend tokens). Cached 60s."""
        now = time.monotonic()
        if not force and self._status_cache and now - self._status_cache[0] < _STATUS_TTL_SECONDS:
            return self._status_cache[1]

        status: dict[str, Any] = {
            "provider": self.provider,
            "model": self.model,
            "fallback_models": self.fallback_models,
            "backup": (
                {"provider": self.backup.provider, "model": self.backup.model, "configured": self.backup.configured}
                if self.backup else None
            ),
            "configured": self.configured,
            "reachable": False,
            "model_available": False,
            "detail": "",
        }
        if not self.configured:
            status["detail"] = f"LLM_API_KEY missing. Get one at {self.preset.key_url}"
        else:
            try:
                async with httpx.AsyncClient(timeout=min(self.timeout, 8)) as client:
                    result = await client.get(f"{self.base_url}/models", headers=self._headers())
                if result.status_code in (401, 403):
                    status["detail"] = "API key rejected by provider"
                elif result.status_code < 400:
                    status["reachable"] = True
                    ids = {
                        str(item.get("id", "")).removeprefix("models/")
                        for item in (result.json().get("data") or [])
                        if isinstance(item, dict)
                    }
                    # Some providers don't list every model; treat empty list as available.
                    status["model_available"] = not ids or self.model in ids
                    if not status["model_available"]:
                        status["detail"] = f"Model '{self.model}' not found for provider"
                else:
                    status["detail"] = f"Provider returned HTTP {result.status_code}"
            except httpx.HTTPError as exc:
                status["detail"] = f"Provider unreachable: {exc.__class__.__name__}"

        self._status_cache = (now, status)
        return status

    # ------------------------------------------------------------- generation
    async def generate_json(
        self,
        evaluator_prompt: str,
        model: str | None = None,
        system: str | None = None,
        temperature: float = 0.0,
    ) -> dict[str, Any]:
        """Send a prompt and return the model's reply parsed as a JSON object."""
        if not self.configured:
            if self.backup and self.backup.configured:
                return await self.backup.generate_json(evaluator_prompt, system=system, temperature=temperature)
            raise AppError(
                code="LLM_NOT_CONFIGURED",
                message=f"API key is not set for provider '{self.provider}'",
                status_code=503,
            )

        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": evaluator_prompt})
        candidates = [model] if model else [self.model, *self.fallback_models]
        parsed: dict[str, Any] | None = None
        last_error: AppError | None = None
        for candidate in candidates:
            payload = {
                "model": candidate,
                "messages": messages,
                "temperature": temperature,
                "response_format": {"type": "json_object"},
            }
            try:
                data = await self._post_with_retry(payload)
                parsed = self._extract(data)
                self.last_call = {"ok": True, "provider": self.provider, "model": candidate, "error": "", "at": int(time.time())}
                usage = llm_usage.get()
                if usage is not None:
                    usage.append({"provider": self.provider, "model": candidate})
                break
            except AppError as exc:
                # Model retired / overloaded / timing out / garbled reply -> try the next model.
                if exc.code in _FALLTHROUGH_CODES:
                    logger.warning("llm.model_failed model=%s code=%s; trying fallback", candidate, exc.code)
                    last_error = exc
                    continue
                self.last_call = {"ok": False, "provider": self.provider, "model": candidate, "error": exc.code, "at": int(time.time())}
                raise
        if parsed is None:
            self.last_call = {
                "ok": False, "provider": self.provider, "model": candidates[-1],
                "error": last_error.code if last_error else "", "at": int(time.time()),
            }
            if self.backup and self.backup.configured and not model:
                logger.warning("llm.switching_to_backup provider=%s", self.backup.provider)
                return await self.backup.generate_json(evaluator_prompt, system=system, temperature=temperature)
            raise last_error or AppError(code="LLM_UNAVAILABLE", message="LLM request failed", status_code=503)
        return parsed

    def _extract(self, data: dict[str, Any]) -> dict[str, Any]:
        try:
            content = data["choices"][0]["message"]["content"] or ""
        except (KeyError, IndexError, TypeError) as exc:
            raise AppError(code="LLM_BAD_PAYLOAD", message="Unexpected provider response shape", status_code=502) from exc
        return self._parse_json_object(content)

    async def _post_with_retry(self, payload: dict[str, Any]) -> dict[str, Any]:
        url = f"{self.base_url}/chat/completions"
        last_error: AppError | None = None

        for attempt in range(self.max_retries + 1):
            try:
                async with httpx.AsyncClient(timeout=self.timeout) as client:
                    result = await client.post(url, json=payload, headers=self._headers())
            except httpx.TimeoutException as exc:
                raise AppError(code="LLM_TIMEOUT", message="Model did not respond in time", status_code=504) from exc
            except httpx.HTTPError as exc:
                if attempt < self.max_retries:  # transient network blip -> one more try
                    await asyncio.sleep(1.5)
                    continue
                raise AppError(
                    code="LLM_UNAVAILABLE",
                    message=f"Cannot reach LLM provider '{self.provider}'",
                    status_code=503,
                ) from exc

            if result.status_code < 400:
                return result.json()

            if result.status_code in (401, 403):
                raise AppError(code="LLM_AUTH", message="LLM API key was rejected", status_code=502)
            if result.status_code == 404:
                raise AppError(
                    code="LLM_MODEL_MISSING",
                    message=f"Model '{payload['model']}' not found for provider '{self.provider}'",
                    status_code=503,
                )
            if result.status_code == 429 or result.status_code >= 500:
                last_error = AppError(
                    code="LLM_RATE_LIMITED" if result.status_code == 429 else "LLM_UNAVAILABLE",
                    message=f"LLM provider returned HTTP {result.status_code}",
                    status_code=503,
                )
                if attempt < self.max_retries:
                    await asyncio.sleep(self._retry_delay(result, attempt))
                    continue
                raise last_error

            logger.warning("llm.bad_request status=%s body=%s", result.status_code, result.text[:300])
            raise AppError(
                code="LLM_BAD_PAYLOAD",
                message=f"LLM provider rejected the request (HTTP {result.status_code})",
                status_code=502,
            )

        raise last_error or AppError(code="LLM_UNAVAILABLE", message="LLM request failed", status_code=503)

    @staticmethod
    def _retry_delay(result: httpx.Response, attempt: int) -> float:
        retry_after = result.headers.get("retry-after")
        try:
            return min(10.0, float(retry_after)) if retry_after else 1.5 * (attempt + 1)
        except ValueError:
            return 1.5 * (attempt + 1)

    @staticmethod
    def _parse_json_object(content: str) -> dict[str, Any]:
        text = content.strip()
        # Strip ```json fences some models add despite JSON mode.
        if text.startswith("```"):
            text = text.strip("`")
            text = text[4:] if text.lower().startswith("json") else text
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            match = _JSON_BLOCK.search(text)
            if not match:
                raise AppError(code="LLM_BAD_JSON", message="Model returned malformed JSON", status_code=502)
            try:
                parsed = json.loads(match.group(0))
            except json.JSONDecodeError as exc:
                raise AppError(code="LLM_BAD_JSON", message="Model returned malformed JSON", status_code=502) from exc

        if not isinstance(parsed, dict):
            raise AppError(code="LLM_BAD_PAYLOAD", message="Model returned a non-object JSON payload", status_code=502)
        return parsed
