import asyncio
import logging

from fastapi import APIRouter, Depends, Request

from app.services import builtin_rules
from app.auth.deps import CurrentUser, current_user
from app.auth.limits import check_daily_limit

from app.core.config import settings
from app.core.dependencies import get_evaluation_pipeline, get_llm_client
from app.db import repository
from app.models.api import (
    EvaluateRequest,
    EvaluateResponse,
    PolicyDefinition,
    PromptOptimizeRequest,
    PromptOptimizeResponse,
)
from app.services.evaluation_pipeline import EvaluationPipeline
from app.services.llm_client import LLMClient

router = APIRouter()
logger = logging.getLogger("veril.api")


@router.post("/evaluate", response_model=EvaluateResponse)
async def evaluate(
    payload: EvaluateRequest,
    request: Request,
    pipeline: EvaluationPipeline = Depends(get_evaluation_pipeline),
    user: CurrentUser = Depends(current_user),
) -> EvaluateResponse:
    check_daily_limit(user.id, user.daily_limit)
    policies = list(payload.policies)
    if payload.use_saved_policies:
        try:
            saved = await asyncio.to_thread(repository.list_policies, user.id, True)
            policies += [
                PolicyDefinition(name=p["name"], category=p["category"], rules=p["rules"], action=p["action"])
                for p in saved
            ]
        except Exception:  # noqa: BLE001 - storage problems must never block an evaluation
            logger.exception("policies.load_failed")

    # The user's adjustments to the built-in rules: words they added become policies, and personal
    # data they switched off doesn't raise the risk.
    extra: dict = {}
    try:
        saved_builtin = await asyncio.to_thread(repository.get_builtin_rules, user.id)
        policies += [PolicyDefinition(**p) for p in builtin_rules.extra_policies(saved_builtin)]
        ignore = builtin_rules.pii_ignored(saved_builtin)
        if ignore:
            extra["pii_ignore"] = ignore
    except Exception:  # noqa: BLE001
        logger.exception("builtin_rules.load_failed")

    result = await pipeline.evaluate(
        prompt=payload.prompt,
        response=payload.response,
        request_id=request.state.request_id,
        policies=policies,
        **extra,
    )
    if isinstance(result, dict):  # test doubles may return plain dicts
        result = EvaluateResponse.model_validate(result)

    from app.admin import settings_store

    if payload.store and settings.store_traces and settings_store.get("store_checks"):
        try:
            result.meta.trace_id = await asyncio.to_thread(
                repository.save_trace,
                result,
                user_id=user.id,
                prompt=payload.prompt,
                response=payload.response,
                source=payload.source,
                platform=payload.platform,
            )
        except Exception:  # noqa: BLE001
            logger.exception("trace.save_failed")
            result.meta.warnings.append("Result could not be saved to history.")
    return result


@router.post("/prompt/optimize", response_model=PromptOptimizeResponse)
async def optimize_prompt(
    payload: PromptOptimizeRequest,
    llm_client: LLMClient = Depends(get_llm_client),
    user: CurrentUser = Depends(current_user),
) -> PromptOptimizeResponse:
    check_daily_limit(user.id, user.daily_limit)
    optimizer_instruction = """
Rewrite the user's prompt so an AI assistant can answer it well. Make it clearer, not longer.

Rules:
- Keep the user's intent, facts, language and voice ("I", "my"). Never add details they didn't give (reasons, names, dates, urgency, numbers).
- Fix spelling and grammar, remove filler, and turn fragments into a clear question or instruction.
- Add at most ONE short hint, and only when it clearly helps the answer: for example "in simple terms", "with a code example", "as a table", "under 150 words".
- If the prompt is already clear, return it unchanged or almost unchanged.
- Keep it short: at most about 1.5 times the original length, and under 40 words unless the original is longer.
- Output only the rewritten prompt: no explanations, labels or templates (no "Role:", "Task:", "Context:").

Return strictly valid JSON using this exact schema:
{"optimized_prompt": "<rewritten prompt>"}

User input:
"""

    model_response = await llm_client.generate_json(
        evaluator_prompt=f"{optimizer_instruction}\n{payload.prompt}"
    )
    optimized = str(model_response.get("optimized_prompt") or "").strip()

    if not optimized:
        optimized = payload.prompt.strip()

    return PromptOptimizeResponse(optimized_prompt=optimized)
