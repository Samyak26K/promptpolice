from functools import lru_cache

from app.services.detectors.pii_detector import PIIDetector
from app.services.evaluation_pipeline import EvaluationPipeline
from app.services.llm_client import LLMClient
from app.services.verification.analyzer import ClaimAnalyzer
from app.services.verification.evidence import EvidenceRetriever
from app.services.verification.verifier import ClaimVerifier


@lru_cache(maxsize=1)
def get_llm_client() -> LLMClient:
    return LLMClient()


@lru_cache(maxsize=1)
def get_evidence_retriever() -> EvidenceRetriever:
    return EvidenceRetriever()


@lru_cache(maxsize=1)
def get_evaluation_pipeline() -> EvaluationPipeline:
    llm = get_llm_client()
    return EvaluationPipeline(
        llm=llm,
        analyzer=ClaimAnalyzer(llm),
        retriever=get_evidence_retriever(),
        verifier=ClaimVerifier(llm),
        pii_detector=PIIDetector(),
    )
