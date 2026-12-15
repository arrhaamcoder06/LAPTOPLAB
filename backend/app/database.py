"""Database engine, session management, and safe schema initialization."""

from pathlib import Path
from typing import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from .config import get_database_url

DATABASE_URL = get_database_url()

# Ensure parent folder exists when using file-backed SQLite (e.g., /var/data/laptoplab.db)
if DATABASE_URL.startswith("sqlite:///") and not DATABASE_URL.startswith("sqlite:///:memory:"):
    db_file_str = DATABASE_URL[len("sqlite:///") :]
    db_parent = Path(db_file_str).parent
    if str(db_parent) and str(db_parent) != ".":
        db_parent.mkdir(parents=True, exist_ok=True)

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db() -> Generator[Session, None, None]:
    """Yield a database session and close it after the request finishes."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create or safely upgrade database tables if needed."""
    from . import models  # noqa: F401

    inspector = inspect(engine)
    if "laptops" in inspector.get_table_names():
        existing_cols = {col["name"] for col in inspector.get_columns("laptops")}
        # Upgrade Milestone 1 placeholder table if it lacks the Milestone 5 schema
        if "model" not in existing_cols:
            with engine.begin() as conn:
                row_count = conn.execute(text("SELECT COUNT(*) FROM laptops")).scalar() or 0
                if row_count == 0:
                    conn.execute(text("DROP TABLE laptops"))

    Base.metadata.create_all(bind=engine)
