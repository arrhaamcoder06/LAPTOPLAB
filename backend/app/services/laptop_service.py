"""Laptop catalog CRUD, search/filtering, and sample seed service."""

from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..models import Laptop


class LaptopCreate(BaseModel):
    """Request payload for creating a laptop record."""

    brand: str = Field(..., min_length=1, max_length=80)
    model: str = Field(..., min_length=1, max_length=140)
    cpu: str = Field(..., min_length=1, max_length=140)
    gpu: str = Field(..., min_length=1, max_length=140)
    ram_gb: int = Field(..., ge=1, le=512)
    storage_gb: int = Field(..., ge=16, le=16384)
    storage_type: str = Field(default="NVMe SSD", min_length=1, max_length=40)
    display: str = Field(..., min_length=1, max_length=140)
    refresh_rate_hz: int = Field(default=60, ge=30, le=600)
    battery_wh: Optional[float] = Field(default=None, gt=0, le=200)
    approx_price_usd: Optional[int] = Field(default=None, ge=0, le=25000)
    notes: Optional[str] = Field(default=None, max_length=280)


class LaptopResponse(BaseModel):
    """Serialized laptop record returned by API endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    brand: str
    model: str
    cpu: str
    gpu: str
    ram_gb: int
    storage_gb: int
    storage_type: str
    display: str
    refresh_rate_hz: int
    battery_wh: Optional[float] = None
    approx_price_usd: Optional[int] = None
    is_sample: bool
    notes: Optional[str] = None


SAMPLE_LAPTOPS = [
    {
        "brand": "ASUS",
        "model": "ROG Zephyrus G14 (Sample)",
        "cpu": "AMD Ryzen 9 8945HS",
        "gpu": "NVIDIA GeForce RTX 4060 Laptop",
        "ram_gb": 16,
        "storage_gb": 1024,
        "storage_type": "PCIe 4.0 NVMe SSD",
        "display": "14.0\" 2880x1800 OLED",
        "refresh_rate_hz": 120,
        "battery_wh": 73.0,
        "approx_price_usd": 1599,
        "is_sample": True,
        "notes": "Sample/demo catalog entry — approximate specs & pricing for comparison demo.",
    },
    {
        "brand": "Lenovo",
        "model": "Legion Pro 5i Gen 9 (Sample)",
        "cpu": "Intel Core i7-14700HX",
        "gpu": "NVIDIA GeForce RTX 4070 Laptop",
        "ram_gb": 32,
        "storage_gb": 1024,
        "storage_type": "PCIe 4.0 NVMe SSD",
        "display": "16.0\" 2560x1600 IPS",
        "refresh_rate_hz": 240,
        "battery_wh": 80.0,
        "approx_price_usd": 1799,
        "is_sample": True,
        "notes": "Sample/demo catalog entry — approximate specs & pricing for comparison demo.",
    },
    {
        "brand": "Apple",
        "model": "MacBook Pro 14 M3 (Sample)",
        "cpu": "Apple M3 (8-core)",
        "gpu": "Apple M3 10-core Integrated",
        "ram_gb": 16,
        "storage_gb": 512,
        "storage_type": "Apple NVMe SSD",
        "display": "14.2\" 3024x1964 Liquid Retina XDR",
        "refresh_rate_hz": 120,
        "battery_wh": 70.0,
        "approx_price_usd": 1599,
        "is_sample": True,
        "notes": "Sample/demo catalog entry — approximate specs & pricing for comparison demo.",
    },
    {
        "brand": "HP",
        "model": "Victus 16 (Sample)",
        "cpu": "AMD Ryzen 7 7840HS",
        "gpu": "NVIDIA GeForce RTX 4050 Laptop",
        "ram_gb": 16,
        "storage_gb": 512,
        "storage_type": "PCIe 4.0 NVMe SSD",
        "display": "16.1\" 1920x1080 IPS",
        "refresh_rate_hz": 144,
        "battery_wh": 70.0,
        "approx_price_usd": 1049,
        "is_sample": True,
        "notes": "Sample/demo catalog entry — approximate specs & pricing for comparison demo.",
    },
    {
        "brand": "Dell",
        "model": "XPS 13 9340 (Sample)",
        "cpu": "Intel Core Ultra 7 155H",
        "gpu": "Intel Arc Graphics (Integrated)",
        "ram_gb": 16,
        "storage_gb": 512,
        "storage_type": "PCIe 4.0 NVMe SSD",
        "display": "13.4\" 1920x1200 IPS",
        "refresh_rate_hz": 120,
        "battery_wh": 55.0,
        "approx_price_usd": 1299,
        "is_sample": True,
        "notes": "Sample/demo catalog entry — approximate specs & pricing for comparison demo.",
    },
    {
        "brand": "Acer",
        "model": "Predator Helios Neo 16 (Sample)",
        "cpu": "Intel Core i9-14900HX",
        "gpu": "NVIDIA GeForce RTX 4070 Laptop",
        "ram_gb": 32,
        "storage_gb": 2048,
        "storage_type": "PCIe 4.0 NVMe SSD",
        "display": "16.0\" 2560x1600 IPS",
        "refresh_rate_hz": 240,
        "battery_wh": 90.0,
        "approx_price_usd": 1899,
        "is_sample": True,
        "notes": "Sample/demo catalog entry — approximate specs & pricing for comparison demo.",
    },
]


def seed_sample_laptops(db: Session) -> int:
    """Populate sample laptop entries once when the laptops table is empty."""
    existing_count = db.query(Laptop).count()
    if existing_count > 0:
        return 0

    for item in SAMPLE_LAPTOPS:
        db.add(Laptop(**item))
    db.commit()
    return len(SAMPLE_LAPTOPS)


def list_laptops(
    db: Session,
    search: Optional[str] = None,
    brand: Optional[str] = None,
    cpu: Optional[str] = None,
    gpu: Optional[str] = None,
    min_price: Optional[int] = None,
    max_price: Optional[int] = None,
) -> List[Laptop]:
    """Query laptops with optional keyword search and attribute filters."""
    query = db.query(Laptop)

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Laptop.brand.ilike(pattern),
                Laptop.model.ilike(pattern),
                Laptop.cpu.ilike(pattern),
                Laptop.gpu.ilike(pattern),
            )
        )

    if brand and brand.strip():
        query = query.filter(Laptop.brand.ilike(f"%{brand.strip()}%"))

    if cpu and cpu.strip():
        query = query.filter(Laptop.cpu.ilike(f"%{cpu.strip()}%"))

    if gpu and gpu.strip():
        query = query.filter(Laptop.gpu.ilike(f"%{gpu.strip()}%"))

    if min_price is not None:
        query = query.filter(Laptop.approx_price_usd.isnot(None), Laptop.approx_price_usd >= min_price)

    if max_price is not None:
        query = query.filter(Laptop.approx_price_usd.isnot(None), Laptop.approx_price_usd <= max_price)

    return query.order_by(Laptop.id.asc()).all()


def get_laptop_by_id(db: Session, laptop_id: int) -> Optional[Laptop]:
    """Return a single laptop record by primary key."""
    return db.query(Laptop).filter(Laptop.id == laptop_id).first()


def create_laptop(db: Session, payload: LaptopCreate) -> Laptop:
    """Insert a user-created laptop record into SQLite."""
    laptop = Laptop(
        brand=payload.brand.strip(),
        model=payload.model.strip(),
        cpu=payload.cpu.strip(),
        gpu=payload.gpu.strip(),
        ram_gb=payload.ram_gb,
        storage_gb=payload.storage_gb,
        storage_type=payload.storage_type.strip(),
        display=payload.display.strip(),
        refresh_rate_hz=payload.refresh_rate_hz,
        battery_wh=payload.battery_wh,
        approx_price_usd=payload.approx_price_usd,
        is_sample=False,
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(laptop)
    db.commit()
    db.refresh(laptop)
    return laptop


def delete_laptop(db: Session, laptop_id: int) -> bool:
    """Delete a laptop record by ID; returns False if not found."""
    laptop = get_laptop_by_id(db, laptop_id)
    if laptop is None:
        return False
    db.delete(laptop)
    db.commit()
    return True
