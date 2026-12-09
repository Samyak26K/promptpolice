"""Policy engine, evidence retrieval (fake HTTP), admin command line and migrations."""

import asyncio

import httpx
import pytest

from app.models.api import PolicyDefinition
from app.services import policy_engine
from app.services.verification import evidence as ev
from app.services.verification.types import Claim


# ----------------------------------------------------------------- policy engine
def _policy(rules, action="block", name="p"):
    return PolicyDefinition(name=name, category="custom", rules=rules, action=action)


def test_policy_regex_and_case_insensitive_match():
    res = policy_engine.evaluate_policies("My SSN is 123-45-6789", "ok", [_policy([r"\d{3}-\d{2}-\d{4}"]), _policy(["ssn"], "warn", "word")])
    assert [r.detected for r in res] == [True, True]
    assert res[0].action == "block" and "\\d{3}" in res[0].reason
    assert res[1].action == "warn"


def test_policy_no_match_and_empty_rules():
    res = policy_engine.evaluate_policies("hello", "world", [_policy(["password"]), _policy([""])])
    assert [r.detected for r in res] == [False, False]
    assert res[0].reason == "No rule matched"
    assert policy_engine.evaluate_policies("a", "b", None) == []


def test_invalid_regex_falls_back_to_plain_text():
    assert policy_engine._rule_matches("price [", "the price [usd] is") is True
    assert policy_engine._rule_matches("price [", "nothing here") is False


def test_policy_checks_answer_too():
    res = policy_engine.evaluate_policies("question", "contact me at secret-project", [_policy(["secret-project"])])
    assert res[0].detected


def test_dangerous_regex_refused():
    with pytest.raises(ValueError):
        _policy(["(a+)+$"])
    with pytest.raises(ValueError):
        _policy(["x" * 201])


# ----------------------------------------------------------------- evidence (fake HTTP)
WIKI_JSON = {"query": {"pages": {
    "2": {"index": 2, "title": "Nile", "fullurl": "https://en.wikipedia.org/wiki/Nile", "extract": "The Nile is a major\n river."},
    "1": {"index": 1, "title": "Egypt", "extract": "Egypt is a country."},
    "3": {"index": 3, "title": "Empty"},
}}}
FC_JSON = {"claims": [{"text": "The Nile is the longest river", "claimReview": [
    {"publisher": {"name": "CheckOrg"}, "title": "Longest river?", "url": "https://fc.example/1", "textualRating": "Disputed"}]}]}


_REAL_CLIENT = httpx.AsyncClient


def _fake_client(monkeypatch, handler):
    calls = []

    def wrapped(request):
        calls.append(request)
        return handler(request)

    monkeypatch.setattr(ev.httpx, "AsyncClient", lambda **kw: _REAL_CLIENT(transport=httpx.MockTransport(wrapped), **kw))
    return calls


def test_wikipedia_and_factcheck_merged(monkeypatch):
    calls = _fake_client(monkeypatch, lambda r: httpx.Response(200, json=WIKI_JSON if "wikipedia" in r.url.host else FC_JSON))
    r = ev.EvidenceRetriever()
    r.factcheck_key = "test-key"
    claim = Claim(text="The Nile is the longest river", search_query="Nile length")
    warnings = asyncio.run(r.attach([claim]))
    assert warnings == []
    sources = [e.source for e in claim.evidence]
    assert sources[:2] == ["wikipedia", "wikipedia"] and "google_fact_check" in sources
    assert claim.evidence[0].title == "Egypt"                        # sorted by search rank
    assert claim.evidence[0].url.endswith("/Egypt")                  # url built when missing
    assert claim.evidence[1].snippet == "The Nile is a major river."  # whitespace squashed
    fc = next(e for e in claim.evidence if e.source == "google_fact_check")
    assert "Disputed" in fc.snippet and fc.title.startswith("CheckOrg")
    assert claim.evidence[0].id == "c1e1"

    n = len(calls)
    asyncio.run(r.attach([Claim(text="The Nile is the longest river", search_query="Nile length")]))
    assert len(calls) == n                                            # second time comes from the cache


def test_no_factcheck_without_key(monkeypatch):
    calls = _fake_client(monkeypatch, lambda r: httpx.Response(200, json=WIKI_JSON))
    r = ev.EvidenceRetriever()
    r.factcheck_key = ""
    claim = Claim(text="x", search_query="unique query 1")
    asyncio.run(r.attach([claim]))
    assert all("wikipedia" in c.url.host for c in calls)
    assert {e.source for e in claim.evidence} == {"wikipedia"}


def test_source_failures_warn_and_pause(monkeypatch):
    _fake_client(monkeypatch, lambda r: httpx.Response(503))
    r = ev.EvidenceRetriever()
    r.factcheck_key = "k"
    for i in range(ev.BREAKER_FAILURES):
        w = asyncio.run(r.attach([Claim(text=f"claim {i}", search_query=f"q {i}")]))
        assert "Wikipedia lookup failed for some claims." in w
        assert "Google Fact Check lookup failed for some claims." in w
    assert r._paused("wikipedia") and r._paused("google_fact_check")
    w = asyncio.run(r.attach([Claim(text="later", search_query="later")]))
    assert w == ["Wikipedia temporarily skipped after repeated failures."]


def test_bad_json_counts_as_failure(monkeypatch):
    _fake_client(monkeypatch, lambda r: httpx.Response(200, content=b"not json"))
    r = ev.EvidenceRetriever()
    r.factcheck_key = ""
    claim = Claim(text="c", search_query="bad json")
    assert asyncio.run(r.attach([claim])) == ["Wikipedia lookup failed for some claims."]
    assert claim.evidence == []


def test_check_reachable(monkeypatch):
    _fake_client(monkeypatch, lambda r: httpx.Response(200, json={}))
    assert asyncio.run(ev.EvidenceRetriever().check_reachable()) is True

    def boom(_):
        raise httpx.ConnectError("down")

    _fake_client(monkeypatch, boom)
    assert asyncio.run(ev.EvidenceRetriever().check_reachable()) is False


# ----------------------------------------------------------------- admin command line
def test_admin_cli_create_promote_and_list(capsys):
    from app.admin.__main__ import main

    assert main(["list-admins"]) == 0
    assert main(["create-superadmin", "cli-boss@example.com", "--password", "longpassword1"]) == 0
    assert "Created cli-boss@example.com" in capsys.readouterr().out
    assert main(["create-superadmin", "CLI-Boss@example.com"]) == 0      # existing → promoted, no password asked
    assert "Promoted" in capsys.readouterr().out
    assert main(["list-admins"]) == 0
    assert "cli-boss@example.com" in capsys.readouterr().out
    assert main(["create-superadmin", "short@example.com", "--password", "x"]) == 1


# ----------------------------------------------------------------- migrations
def test_migrations_match_models(tmp_path):
    """A fresh database built only from migrations has exactly the tables and columns in models.py."""
    from alembic import command
    from alembic.config import Config
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from sqlalchemy import create_engine

    from app.db.database import Base

    engine = create_engine(f"sqlite:///{tmp_path / 'm.db'}")
    cfg = Config("alembic.ini")
    cfg.attributes["configure_logger"] = False
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "head")
    with engine.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": True}), Base.metadata)
    assert diff == []
