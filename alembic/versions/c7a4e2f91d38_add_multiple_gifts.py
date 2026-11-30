"""add multiple gifts: gifts.is_multiple and claims.is_exclusive

Revision ID: c7a4e2f91d38
Revises: b3e8d1c7a925
Create Date: 2026-11-30 22:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c7a4e2f91d38"
down_revision: str | Sequence[str] | None = "b3e8d1c7a925"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    A gift its owner marks as multiple stays open to claim after it is claimed
    (NEU-2662). `unique (gift_id)` on `claims` did two jobs, and only one of
    them goes away (ADR 0018): it stopped a gift holding two claims, which a
    multiple gift must now be allowed to, and it decided a claim race, which is
    still wanted for every ordinary gift. So each claim records whether it was
    made as the only one, and the database enforces one rule per constraint:

    * `uq_claims_gift_user` — one claim per account per gift, always;
    * `uq_claims_gift_exclusive` — a partial unique index, one exclusive claim
      per gift.

    Every existing gift is ordinary and every existing claim is exclusive, so
    no gift changes behaviour on upgrade.
    """
    # Plain ADD COLUMNs: neither recreates a table. `gifts` cannot be recreated
    # under `render_as_batch` while `claims.gift_id` points at it.
    op.add_column(
        "gifts",
        sa.Column("is_multiple", sa.Boolean(), nullable=False, server_default=sa.text("0")),
    )
    op.add_column(
        "claims",
        sa.Column("is_exclusive", sa.Boolean(), nullable=False, server_default=sa.text("1")),
    )

    # Recreating `claims` is safe: nothing holds a foreign key into it. The
    # server default only existed to backfill the rows above — every claim the
    # app writes states whether it is exclusive, and a default would let a
    # forgotten one through as exclusive without anyone deciding so.
    with op.batch_alter_table("claims", schema=None) as batch_op:
        batch_op.alter_column("is_exclusive", server_default=None)
        batch_op.drop_constraint("uq_claims_gift", type_="unique")
        batch_op.create_unique_constraint("uq_claims_gift_user", ["gift_id", "user_id"])

    op.create_index(
        "uq_claims_gift_exclusive",
        "claims",
        ["gift_id"],
        unique=True,
        sqlite_where=sa.text("is_exclusive"),
        postgresql_where=sa.text("is_exclusive"),
    )


def downgrade() -> None:
    """Downgrade schema.

    Restores `unique (gift_id)`, which cannot hold while any gift has more than
    one claim. Rather than delete somebody's claim — with its purchase and
    amount paid — to make the constraint fit, the downgrade refuses before it
    changes anything. Same line the revision that created `claims` took: a
    dropped claim silently invites two people to buy the same present.
    """
    crowded = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT COUNT(*) FROM "
                "(SELECT gift_id FROM claims GROUP BY gift_id HAVING COUNT(*) > 1)"
            )
        )
        .scalar_one()
    )
    if crowded:
        raise RuntimeError(
            f"Cannot downgrade: {crowded} gift(s) hold more than one claim, and the "
            "previous schema allows one claim per gift. Release the extra claims "
            "first; this downgrade will not delete them."
        )

    op.drop_index("uq_claims_gift_exclusive", table_name="claims")
    with op.batch_alter_table("claims", schema=None) as batch_op:
        batch_op.drop_constraint("uq_claims_gift_user", type_="unique")
        batch_op.drop_column("is_exclusive")
        batch_op.create_unique_constraint("uq_claims_gift", ["gift_id"])

    # A native DROP COLUMN, not a batch: recreating `gifts` would be refused
    # while `claims` still points at it.
    op.drop_column("gifts", "is_multiple")
