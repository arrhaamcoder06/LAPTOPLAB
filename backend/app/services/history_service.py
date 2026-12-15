"""Unified test history persistence service backed by SQLite."""

from datetime import datetime
import json
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..models import TestHistoryEntry


class TestHistoryCreate(BaseModel):
    """Validated payload for creating a test history record."""

    test_name: str = Field(..., min_length=1, max_length=120)
    category: str = Field(..., min_length=1, max_length=40)
    result_summary: str = Field(..., min_length=1, max_length=240)
    status: str = Field(default="Completed", min_length=1, max_length=40)
    details: Optional[Dict[str, Any]] = None


class TestHistoryResponse(BaseModel):
    """Serialized test history record returned by API endpoints."""

    id: int
    test_name: str
    category: str
    result_summary: str
    status: str
    details: Optional[Dict[str, Any]] = None
    created_at: datetime


def _serialize_entry(entry: TestHistoryEntry) -> TestHistoryResponse:
    parsed_details: Optional[Dict[str, Any]] = None
    if entry.details_json:
        try:
            loaded = json.loads(entry.details_json)
            if isinstance(loaded, dict):
                parsed_details = loaded
        except (ValueError, TypeError):
            parsed_details = None

    return TestHistoryResponse(
        id=entry.id,
        test_name=entry.test_name,
        category=entry.category,
        result_summary=entry.result_summary,
        status=entry.status,
        details=parsed_details,
        created_at=entry.created_at,
    )


def list_history(
    db: Session,
    category: Optional[str] = None,
    limit: int = 100,
) -> List[TestHistoryResponse]:
    """Return test history entries ordered newest first."""
    query = db.query(TestHistoryEntry)
    if category and category.strip() and category.strip().lower() != "all":
        query = query.filter(TestHistoryEntry.category == category.strip().lower())

    entries = (
        query.order_by(TestHistoryEntry.created_at.desc(), TestHistoryEntry.id.desc())
        .limit(max(1, min(500, limit)))
        .all()
    )
    return [_serialize_entry(entry) for entry in entries]


def get_history_entry(db: Session, entry_id: int) -> Optional[TestHistoryResponse]:
    """Fetch a single test history record by ID."""
    entry = db.query(TestHistoryEntry).filter(TestHistoryEntry.id == entry_id).first()
    if entry is None:
        return None
    return _serialize_entry(entry)


def create_history_entry(db: Session, payload: TestHistoryCreate) -> TestHistoryResponse:
    """Persist a new diagnostic snapshot or benchmark result in SQLite."""
    details_str: Optional[str] = None
    if payload.details is not None:
        details_str = json.dumps(payload.details, default=str)

    entry = TestHistoryEntry(
        test_name=payload.test_name.strip(),
        category=payload.category.strip().lower(),
        result_summary=payload.result_summary.strip(),
        status=payload.status.strip(),
        details_json=details_str,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return _serialize_entry(entry)


def delete_history_entry(db: Session, entry_id: int) -> bool:
    """Delete an individual test history record by ID."""
    entry = db.query(TestHistoryEntry).filter(TestHistoryEntry.id == entry_id).first()
    if entry is None:
        return False
    db.delete(entry)
    db.commit()
    return True


def clear_history(db: Session, category: Optional[str] = None) -> int:
    """Delete all history records (or all within a category) and return deleted count."""
    query = db.query(TestHistoryEntry)
    if category and category.strip() and category.strip().lower() != "all":
        query = query.filter(TestHistoryEntry.category == category.strip().lower())
    deleted_count = query.delete(synchronize_session=False)
    db.commit()
    return int(deleted_count)


def get_latest_benchmarks_from_history(db: Session) -> Dict[str, Optional[Dict[str, Any]]]:
    """Look up the latest saved Browser CPU and Browser RAM benchmark records from SQLite."""
    latest_cpu: Optional[Dict[str, Any]] = None
    latest_ram: Optional[Dict[str, Any]] = None

    recent = (
        db.query(TestHistoryEntry)
        .filter(TestHistoryEntry.category == "benchmark")
        .order_by(TestHistoryEntry.created_at.desc(), TestHistoryEntry.id.desc())
        .limit(50)
        .all()
    )
    for row in recent:
        serialized = _serialize_entry(row)
        name_lower = row.test_name.lower()
        if latest_cpu is None and "cpu" in name_lower:
            latest_cpu = {
                "test_name": row.test_name,
                "result_summary": row.result_summary,
                "status": row.status,
                "created_at": serialized.created_at.isoformat(),
                **(serialized.details or {}),
            }
        elif latest_ram is None and "ram" in name_lower:
            latest_ram = {
                "test_name": row.test_name,
                "result_summary": row.result_summary,
                "status": row.status,
                "created_at": serialized.created_at.isoformat(),
                **(serialized.details or {}),
            }
        if latest_cpu is not None and latest_ram is not None:
            break

    return {"cpu": latest_cpu, "ram": latest_ram}
