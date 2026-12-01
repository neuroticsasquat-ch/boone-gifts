"""add gift position: gifts.position, backfilled per list by id

Revision ID: e5b1d8a3c726
Revises: c7a4e2f91d38
Create Date: 2026-11-30 23:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e5b1d8a3c726"
down_revision: str | Sequence[str] | None = "c7a4e2f91d38"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    Gifts get a stored place in their list's arrangement (NEU-2670, ADR 0019).
    Each list's gifts are numbered 0..n-1 by id, which is the "As added" order
    the list page showed before there was a column to read.

    The column is added NOT NULL with a server default, then backfilled, rather
    than added nullable and tightened afterwards: tightening a column needs a
    batch recreate of `gifts`, and SQLite refuses to drop `gifts` while
    `claims.gift_id` points at it (the same reason `c7a4e2f91d38` adds
    `is_multiple` with a plain ADD COLUMN). The default stays on the table,
    harmless: the app always writes the column, and a tie on `position` is
    broken by id.
    """
    op.add_column(
        "gifts",
        sa.Column("position", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.execute(
        """
        UPDATE gifts
        SET position = (
            SELECT COUNT(*) FROM gifts AS earlier
            WHERE earlier.list_id = gifts.list_id AND earlier.id < gifts.id
        )
        """
    )


def downgrade() -> None:
    """Downgrade schema.

    A native DROP COLUMN, not a batch: recreating `gifts` would be refused while
    `claims` points at it. The arrangement is lost, and the list reads in
    whatever order the database returns, as it did before.
    """
    op.drop_column("gifts", "position")
