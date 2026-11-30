"""LLM client: model fallback and cross-provider backup (no network)."""

import asyncio

import pytest

from app.core.config import settings
from app.core.errors import AppError
from app.services.llm_client import LLMClient, llm_usage


def make_client(monkeypatch, behaviour: dict[str, object]) -> LLMClient:
    """behaviour maps model name -> dict to return, or error code to raise."""
    monkeypatch.setattr(settings, "llm_provider", "gemini")
    monkeypatch.setattr(settings, "llm_api_key", "k1")
    monkeypatch.setattr(settings, "llm_model", "g-main")
    monkeypatch.setattr(settings, "llm_fallback_models", "g-fallback")
    monkeypatch.setattr(settings, "llm_backup_provider", "groq")
    monkeypatch.setattr(settings, "llm_backup_api_key", "k2")
    monkeypatch.setattr(settings, "llm_backup_model", "q-main")
    client = LLMClient()

    async def fake_post(self, payload):
        outcome = behaviour[payload["model"]]
        if isinstance(outcome, str):
            raise AppError(code=outcome, message=outcome, status_code=503)
        return {"choices": [{"message": {"content": __import__("json").dumps(outcome)}}]}

    monkeypatch.setattr(LLMClient, "_post_with_retry", fake_post)
    return client


def call(client):
    usage: list = []
    token = llm_usage.set(usage)
    try:
        return asyncio.run(client.generate_json("give JSON")), usage
    finally:
        llm_usage.reset(token)


def test_primary_model_answers(monkeypatch):
    client = make_client(monkeypatch, {"g-main": {"ok": 1}})
    result, usage = call(client)
    assert result == {"ok": 1}
    assert usage == [{"provider": "gemini", "model": "g-main"}]


def test_falls_back_to_second_model_then_to_groq(monkeypatch):
    client = make_client(monkeypatch, {"g-main": "LLM_RATE_LIMITED", "g-fallback": "LLM_UNAVAILABLE",
                                       "q-main": {"ok": "groq"}})
    result, usage = call(client)
    assert result == {"ok": "groq"}
    assert usage == [{"provider": "groq", "model": "q-main"}]


def test_raises_when_everything_fails(monkeypatch):
    client = make_client(monkeypatch, {"g-main": "LLM_TIMEOUT", "g-fallback": "LLM_TIMEOUT",
                                       "q-main": "LLM_TIMEOUT", "qwen/qwen3.8-27b": "LLM_TIMEOUT", "openai/gpt-oss-20b": "LLM_TIMEOUT"})
    with pytest.raises(AppError):
        call(client)


def test_backup_without_key_is_skipped(monkeypatch):
    client = make_client(monkeypatch, {"g-main": "LLM_TIMEOUT", "g-fallback": "LLM_TIMEOUT"})
    client.backup.api_key = ""
    with pytest.raises(AppError):
        call(client)
