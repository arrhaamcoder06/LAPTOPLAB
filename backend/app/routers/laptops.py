"""Laptop database & catalog API router."""

from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..services.laptop_service import (
    LaptopCreate,
    LaptopResponse,
    create_laptop,
    delete_laptop,
    get_laptop_by_id,
    list_laptops,
)

router = APIRouter(prefix="/api/laptops", tags=["laptops"])


@router.get("", response_model=List[LaptopResponse])
def read_laptops(
    search: Optional[str] = Query(default=None, description="Keyword across brand, model, CPU, GPU"),
    brand: Optional[str] = Query(default=None, description="Filter by brand"),
    cpu: Optional[str] = Query(default=None, description="Filter by CPU"),
    gpu: Optional[str] = Query(default=None, description="Filter by GPU"),
    min_price: Optional[int] = Query(default=None, ge=0, description="Minimum approximate price (USD)"),
    max_price: Optional[int] = Query(default=None, ge=0, description="Maximum approximate price (USD)"),
    db: Session = Depends(get_db),
) -> List[LaptopResponse]:
    """List laptops from SQLite with optional search and attribute filters."""
    return list_laptops(
        db=db,
        search=search,
        brand=brand,
        cpu=cpu,
        gpu=gpu,
        min_price=min_price,
        max_price=max_price,
    )


@router.get("/{laptop_id}", response_model=LaptopResponse)
def read_laptop(laptop_id: int, db: Session = Depends(get_db)) -> LaptopResponse:
    """Retrieve a single laptop specification by ID."""
    laptop = get_laptop_by_id(db, laptop_id)
    if laptop is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laptop not found")
    return laptop


@router.post("", response_model=LaptopResponse, status_code=status.HTTP_201_CREATED)
def add_laptop(payload: LaptopCreate, db: Session = Depends(get_db)) -> LaptopResponse:
    """Create a new laptop record in SQLite."""
    return create_laptop(db, payload)


@router.delete("/{laptop_id}")
def remove_laptop(laptop_id: int, db: Session = Depends(get_db)) -> Dict[str, object]:
    """Delete a laptop record by ID."""
    deleted = delete_laptop(db, laptop_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laptop not found")
    return {"deleted": True, "id": laptop_id}
