import os
from datetime import UTC, datetime

from sqlalchemy import JSON, ForeignKey, Index, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

HOSTED = bool(os.environ.get("VERCEL")) or os.environ.get("TRACEWISE_ENV") == "production"
if HOSTED and not os.environ.get("DATABASE_URL"):
    raise RuntimeError("DATABASE_URL must be set in production (no SQLite fallback on serverless)")
DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./tracewise.db")
# Hosted Postgres providers hand out postgres:// URLs; SQLAlchemy needs the driver named.
for prefix in ("postgres://", "postgresql://"):
    if DATABASE_URL.startswith(prefix):
        DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL[len(prefix) :]
engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {},
    pool_pre_ping=True,
)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


def now() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(100))
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(default=now)


class Analysis(Base):
    __tablename__ = "analyses"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(16), default="queued")  # queued|running|done|failed
    error: Mapped[str | None] = mapped_column(Text)
    summary: Mapped[dict | None] = mapped_column(JSON)
    result: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(default=now)
    finished_at: Mapped[datetime | None]
    incidents: Mapped[list["Incident"]] = relationship(back_populates="analysis", cascade="all, delete-orphan")
    __table_args__ = (Index("ix_analyses_owner_created", "owner_id", "created_at"),)


class Incident(Base):
    __tablename__ = "incidents"
    id: Mapped[int] = mapped_column(primary_key=True)
    analysis_id: Mapped[int] = mapped_column(ForeignKey("analyses.id", ondelete="CASCADE"))
    fingerprint: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(Text)
    severity: Mapped[str] = mapped_column(String(8))
    session_count: Mapped[int]
    max_score: Mapped[float]
    first_seen: Mapped[str | None] = mapped_column(String(32))
    last_seen: Mapped[str | None] = mapped_column(String(32))
    signature: Mapped[list] = mapped_column(JSON)
    session_keys: Mapped[list] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(12), default="open")  # open|acknowledged|resolved
    verdict: Mapped[str | None] = mapped_column(String(16))  # true_positive|false_positive
    brief: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(default=now)
    analysis: Mapped[Analysis] = relationship(back_populates="incidents")
    __table_args__ = (
        Index("ix_incidents_analysis", "analysis_id"),
        Index("ix_incidents_fingerprint", "fingerprint"),
    )


class Attempt(Base):
    """One row per throttled action (login, signup, email check). Shared across serverless instances."""

    __tablename__ = "attempts"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(400))
    at: Mapped[datetime] = mapped_column(default=now)
    __table_args__ = (Index("ix_attempts_key_at", "key", "at"),)
