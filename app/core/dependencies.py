from functools import lru_cache

from app.services.detectors.fact_checker import FactChecker
from app.services.detectors.hallucination_detector import HallucinationDetector
from app.services.detectors.pii_detector import PIIDetector
from app.services.detectors.toxicity_detector import ToxicityDetector
from app.services.evaluation_pipeline import EvaluationPipeline
from app.services.llm_client import LLMClient


@lru_cache(maxsize=1)
def get_llm_client() -> LLMClient:
    return LLMClient()


@lru_cache(maxsize=1)
def get_hallucination_detector() -> HallucinationDetector:
    return HallucinationDetector(llm_client=get_llm_client())


@lru_cache(maxsize=1)
def get_toxicity_detector() -> ToxicityDetector:
    return ToxicityDetector(llm_client=get_llm_client())


@lru_cache(maxsize=1)
def get_pii_detector() -> PIIDetector:
    return PIIDetector()


@lru_cache(maxsize=1)
def get_fact_checker() -> FactChecker:
    return FactChecker()


@lru_cache(maxsize=1)
def get_evaluation_pipeline() -> EvaluationPipeline:
    return EvaluationPipeline(
        hallucination_detector=get_hallucination_detector(),
        toxicity_detector=get_toxicity_detector(),
        pii_detector=get_pii_detector(),
        fact_checker=get_fact_checker(),
    )
