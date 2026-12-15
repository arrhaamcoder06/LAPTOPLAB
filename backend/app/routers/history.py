"""Unified test history and diagnostic snapshots API router."""

from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..services.history_service import (
    TestHistoryCreate,
    TestHistoryResponse,
    clear_history,
    create_history_entry,
    delete_history_entry,
    get_history_entry,
    list_history,
)

router = APIRouter(prefix="/api/history", tags=["history"])


@router.get("", response_model=List[TestHistoryResponse])
def read_history(
    category: Optional[str] = Query(default=None, description="Filter by category (diagnostic, benchmark, network, snapshot)"),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> List[TestHistoryResponse]:
    """List persisted diagnostic snapshots and benchmark runs newest first."""
    return list_history(db=db, category=category, limit=limit)


@router.get("/{entry_id}", response_model=TestHistoryResponse)
def read_history_item(entry_id: int, db: Session = Depends(get_db)) -> TestHistoryResponse:
    """Retrieve a single test history record by ID."""
    item = get_history_entry(db, entry_id)
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="History entry not found")
    return item


@router.post("", response_model=TestHistoryResponse, status_code=status.HTTP_201_CREATED)
def add_history_item(payload: TestHistoryCreate, db: Session = Depends(get_db)) -> TestHistoryResponse:
    """Store a diagnostic snapshot or benchmark result in SQLite."""
    return create_history_entry(db, payload)


@router.delete("/{entry_id}")
def remove_history_item(entry_id: int, db: Session = Depends(get_db)) -> Dict[str, object]:
    """Delete an individual test history entry."""
    deleted = delete_history_entry(db, entry_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="History entry not found")
    return {"deleted": True, "id": entry_id}


@router.delete("")
def clear_all_history(
    category: Optional[str] = Query(default=None, description="Optional category to clear"),
    db: Session = Depends(get_db),
) -> Dict[str, object]:
    """Clear all test history records (or all within a category)."""
    count = clear_history(db, category=category)
    return {"cleared": True, "deleted_count": count}
