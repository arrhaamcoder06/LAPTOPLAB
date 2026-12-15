"""PDF Health Report generation API router."""

from typing import Optional

from fastapi import APIRouter, Body, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..services.report_service import ReportGenerateRequest, build_health_report_bundle

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.post("/pdf")
def generate_pdf_report_post(
    payload: Optional[ReportGenerateRequest] = Body(default=None),
    db: Session = Depends(get_db),
) -> Response:
    """Generate and download a PDF health report using live diagnostics and optional browser telemetry."""
    pdf_bytes, filename = build_health_report_bundle(db=db, req=payload)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/pdf")
def generate_pdf_report_get(
    save_snapshot: bool = Query(default=True, description="Also save a snapshot entry to test_history"),
    db: Session = Depends(get_db),
) -> Response:
    """Generate and download a PDF health report directly from live backend diagnostics."""
    pdf_bytes, filename = build_health_report_bundle(
        db=db,
        req=ReportGenerateRequest(save_snapshot=save_snapshot),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )
