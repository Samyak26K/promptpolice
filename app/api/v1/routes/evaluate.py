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
You are an expert AI prompt engineer.

Your task is to rewrite the user's prompt to make it significantly more effective for AI systems.

Rules:
- Improve clarity, specificity, and completeness
- Expand vague queries into meaningful, answerable prompts
- Add necessary context if missing
- Convert short or unclear input into a well-structured instruction
- Keep the original intent EXACTLY the same
- Do NOT repeat the original prompt
- Do NOT explain anything
- Output ONLY the improved prompt
- Do NOT output meta labels, wrappers, or template headers (for example: Role:, Task:, Context:, Constraints:, Output format:)
- Return a natural, polished prompt sentence or paragraph only

If the input is too short or unclear:
-> intelligently expand it into a proper question or task

Return strictly valid JSON using this exact schema:
{"optimized_prompt": "<improved prompt>"}

User input:
"""

    model_response = await llm_client.generate_json(
        evaluator_prompt=f"{optimizer_instruction}\n{payload.prompt}"
    )
    optimized = str(model_response.get("optimized_prompt") or "").strip()

    if not optimized:
        optimized = payload.prompt.strip()

    return PromptOptimizeResponse(optimized_prompt=optimized)
