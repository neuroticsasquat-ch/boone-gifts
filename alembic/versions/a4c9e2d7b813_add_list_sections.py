"""add list sections: list_sections table, gifts.section_id

Revision ID: a4c9e2d7b813
Revises: e5b1d8a3c726
Create Date: 2026-12-01 01:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a4c9e2d7b813"
down_revision: str | Sequence[str] | None = "e5b1d8a3c726"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    Purely additive (NEU-2672, ADR 0019). No backfill: every existing gift is
    left unsectioned, so every list reads exactly as it did.
    """
    op.create_table(
        "list_sections",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("list_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(),
            server_default=sa.text("(CURRENT_TIMESTAMP)"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(),
            server_default=sa.text("(CURRENT_TIMESTAMP)"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["list_id"], ["lists.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("list_id", "name", name="uq_list_sections_list_name"),
    )
    op.create_index(op.f("ix_list_sections_list_id"), "list_sections", ["list_id"], unique=False)

    # Raw DDL, not op.add_column, for the reason b5e1c7d92a04 gives: alembic
    # renders a ForeignKey column as ADD COLUMN plus an ADD CONSTRAINT SQLite
    # cannot run, and batch mode would recreate `gifts`, which SQLite refuses
    # while `claims.gift_id` points at it. An inline REFERENCES with a NULL
    # default is accepted, and enforced under PRAGMA foreign_keys=ON.
    op.execute("ALTER TABLE gifts ADD COLUMN section_id INTEGER REFERENCES list_sections(id)")
    op.create_index(op.f("ix_gifts_section_id"), "gifts", ["section_id"], unique=False)


def downgrade() -> None:
    """Downgrade schema.

    A native DROP COLUMN, not a batch, for the same reason as the upgrade. Every
    gift stays on its list; only the grouping is lost.
    """
    op.drop_index(op.f("ix_gifts_section_id"), table_name="gifts")
    op.drop_column("gifts", "section_id")
    op.drop_index(op.f("ix_list_sections_list_id"), table_name="list_sections")
    op.drop_table("list_sections")
