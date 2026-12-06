import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError

from app.api.v1.router import router as api_v1_router
from app.core.errors import AppError
from app.core.config import settings
from app.core.dependencies import get_evidence_retriever, get_llm_client
from app.db.database import engine, init_db
from app.core.logging import configure_logging


configure_logging()
logger = logging.getLogger("veril.api")

app = FastAPI(
    title="VeriL API",
    version="0.2.0",
    description="VeriL - LLM reliability and hallucination detection API",
)

app.add_middleware(
    CORSMiddleware,
    # Production: only the dashboard origins in CORS_ORIGINS. Dev: also any localhost port.
    # (The extension calls the API from its background worker with host permissions, so it doesn't need CORS.)
    allow_origins=[o.strip().rstrip("/") for o in settings.cors_origins.split(",") if o.strip()],
    allow_origin_regex=None if settings.app_env == "production" else r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,  # we use bearer tokens, not cookies
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-Id"],
)

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",  # API answers hold private data; never cache them
}


@app.middleware("http")
async def request_context_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id", str(uuid.uuid4()))
    request.state.request_id = request_id
    start = time.perf_counter()

    response = await call_next(request)

    latency_ms = int((time.perf_counter() - start) * 1000)
    response.headers["x-request-id"] = request_id
    for k, v in SECURITY_HEADERS.items():
        response.headers.setdefault(k, v)
    if settings.app_env == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    response.headers["x-latency-ms"] = str(latency_ms)
    logger.info(
        "request.completed",
        extra={
            "request_id": request_id,
            "path": request.url.path,
            "method": request.method,
            "status_code": response.status_code,
            "latency_ms": latency_ms,
        },
    )
    return response


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError):
    logger.error(
        "request.failed",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "path": request.url.path,
            "code": exc.code,
            "error_message": exc.message,
        },
    )
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message}},
    )


def _validation_message(exc: RequestValidationError) -> str:
    """First problem in plain words (pydantic's msg never contains the submitted value)."""
    errs = exc.errors()
    if not errs:
        return "Request payload validation failed"
    e = errs[0]
    field = ".".join(str(x) for x in e.get("loc", [])[1:] if not isinstance(x, int)) or "request"
    msg = str(e.get("msg", "is invalid")).removeprefix("Value error, ")
    return f"{field}: {msg}"


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    logger.warning(
        "request.validation_failed",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "path": request.url.path,
            # field + reason only: never log the submitted values (they can be passwords)
            "errors": [{"loc": e.get("loc"), "type": e.get("type")} for e in exc.errors()],
        },
    )
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "INVALID_REQUEST",
                "message": _validation_message(exc),
            }
        },
    )


app.include_router(api_v1_router, prefix="/api/v1")


@app.on_event("startup")
async def startup_diagnostics() -> None:
    init_db()
    try:  # data retention set by the super admin (0 = keep forever)
        from app.admin import service as admin_service, settings_store

        removed = admin_service.purge_old_checks(int(settings_store.get("retention_days") or 0))
        if removed:
            print(f"- Retention: deleted {removed} old checks")
    except Exception as exc:  # noqa: BLE001
        print(f"- Retention skipped: {exc}")
    llm = await get_llm_client().get_status(force=True)
    wiki = await get_evidence_retriever().check_reachable()
    print("[VeriL STARTUP]")
    print(f"- LLM provider: {llm['provider']}  model: {llm['model']}  fallbacks: {llm['fallback_models']}")
    print(f"- LLM reachable: {llm['reachable']}  model listed: {llm['model_available']}")
    if llm["detail"]:
        print(f"- LLM note: {llm['detail']}")
    print(f"- Wikipedia reachable: {wiki}")
    print(f"- Google Fact Check: {'configured' if settings.google_fact_api_key else 'not configured'}")
    print(f"- Database: {engine.url.render_as_string(hide_password=True)}  store traces: {settings.store_traces}")
    if llm.get("backup"):
        b = llm["backup"]
        print(f"- Backup LLM: {b['provider']} {b['model']} configured={b['configured']}")


@app.get("/health")
async def health_check() -> dict:
    llm_client = get_llm_client()
    llm = await llm_client.get_status()
    last = llm_client.last_call
    working = llm["reachable"] and llm["model_available"] and (last is None or last["ok"])
    return {
        "backend": "running",
        "llm_provider": llm["provider"],
        "llm_model": llm["model"],
        "llm": "working" if working else "failed",
        "llm_detail": llm["detail"] or ("" if last is None or last["ok"] else f"last call failed: {last['error']}"),
        "llm_last_call": last,
        "google_fact_check": "configured" if settings.google_fact_api_key else "not_configured",
    }
