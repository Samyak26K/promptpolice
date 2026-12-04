from fastapi import APIRouter

from app.api.v1.routes.evaluate import router as evaluate_router
from app.api.v1.routes.traces import router as traces_router
from app.api.v1.routes.admin import router as admin_router
from app.api.v1.routes.auth import router as auth_router

router = APIRouter()
router.include_router(evaluate_router, tags=["evaluation"])
router.include_router(traces_router, tags=["history"])
router.include_router(auth_router, tags=["accounts"])
router.include_router(admin_router, tags=["admin"])
