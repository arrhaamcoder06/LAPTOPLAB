"""SQLAlchemy ORM models for PROJECT_LAPTOPLAB."""

from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Float, Integer, String, Text

from .database import Base


class Laptop(Base):
    """Represents a laptop specification entry in the SQLite inventory."""

    __tablename__ = "laptops"

    id = Column(Integer, primary_key=True, index=True)
    brand = Column(String(80), nullable=False, index=True)
    model = Column(String(140), nullable=False, index=True)
    cpu = Column(String(140), nullable=False, index=True)
    gpu = Column(String(140), nullable=False, index=True)
    ram_gb = Column(Integer, nullable=False)
    storage_gb = Column(Integer, nullable=False)
    storage_type = Column(String(40), nullable=False, default="NVMe SSD")
    display = Column(String(140), nullable=False)
    refresh_rate_hz = Column(Integer, nullable=False, default=60)
    battery_wh = Column(Float, nullable=True)
    approx_price_usd = Column(Integer, nullable=True)
    is_sample = Column(Boolean, nullable=False, default=False)
    notes = Column(String(280), nullable=True)
    created_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )


class TestHistoryEntry(Base):
    """Unified SQLite history record for diagnostic snapshots and benchmark runs."""

    __tablename__ = "test_history"

    id = Column(Integer, primary_key=True, index=True)
    test_name = Column(String(120), nullable=False, index=True)
    category = Column(String(40), nullable=False, index=True)
    result_summary = Column(String(240), nullable=False)
    status = Column(String(40), nullable=False, default="Completed")
    details_json = Column(Text, nullable=True)
    created_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
