"""add durable notification delivery deduplication

Revision ID: e37d09a6b412
Revises: f4c2a1b8d7e1
Create Date: 2026-12-10
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e37d09a6b412"
down_revision: Union[str, Sequence[str], None] = "f4c2a1b8d7e1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _runtime_role_name() -> str:
    import os

    role = os.getenv("KITE_RUNTIME_DB_ROLE", "kite_runtime").strip() or "kite_runtime"
    if role != "kite_runtime":
        raise RuntimeError("Notification delivery grants must target the kite_runtime role.")
    return role


def upgrade() -> None:
    bind = op.get_bind()
    schema = "public" if bind.dialect.name == "postgresql" else None
    inspector = sa.inspect(bind)
    if "notification_deliveries" not in set(inspector.get_table_names(schema=schema)):
        op.create_table(
            "notification_deliveries",
            sa.Column("user_id", sa.Integer(), nullable=False),
            sa.Column("event_key", sa.String(length=160), nullable=False),
            sa.Column(
                "delivered_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.func.now(),
            ),
            sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("user_id", "event_key"),
        )
    else:
        columns = {
            column["name"]
            for column in inspector.get_columns("notification_deliveries", schema=schema)
        }
        primary_key = inspector.get_pk_constraint("notification_deliveries", schema=schema)
        foreign_keys = inspector.get_foreign_keys("notification_deliveries", schema=schema)
        if (
            not {"user_id", "event_key", "delivered_at"}.issubset(columns)
            or primary_key.get("constrained_columns") != ["user_id", "event_key"]
            or not any(
                foreign_key.get("constrained_columns") == ["user_id"]
                and foreign_key.get("referred_table") == "users"
                for foreign_key in foreign_keys
            )
        ):
            raise RuntimeError(
                "Existing notification_deliveries table has an unsupported schema."
            )

    if op.get_bind().dialect.name == "postgresql":
        bind = op.get_bind()
        preparer = bind.dialect.identifier_preparer
        role_identifier = preparer.quote(_runtime_role_name())
        client_roles = set(bind.execute(sa.text(
            "SELECT rolname FROM pg_roles "
            "WHERE rolname IN ('anon', 'authenticated', 'service_role')"
        )).scalars())
        revoke_target = ", ".join(
            ["PUBLIC"] + [preparer.quote(client_role) for client_role in sorted(client_roles)]
        )
        op.execute("ALTER TABLE public.notification_deliveries DISABLE ROW LEVEL SECURITY")
        op.execute(
            "REVOKE ALL PRIVILEGES ON TABLE public.notification_deliveries FROM "
            + revoke_target
        )
        op.execute(
            "GRANT SELECT, INSERT, DELETE ON TABLE public.notification_deliveries TO "
            + role_identifier
        )


def downgrade() -> None:
    bind = op.get_bind()
    if "notification_deliveries" in sa.inspect(bind).get_table_names(
        schema="public" if bind.dialect.name == "postgresql" else None,
    ):
        deliveries = sa.table(
            "notification_deliveries",
            sa.column("user_id", sa.Integer()),
            sa.column("event_key", sa.String()),
        )
        if bind.execute(sa.select(sa.func.count()).select_from(deliveries)).scalar_one():
            raise RuntimeError(
                "Refusing to downgrade while notification delivery records exist."
            )
    if bind.dialect.name == "postgresql":
        preparer = bind.dialect.identifier_preparer
        role_identifier = preparer.quote(_runtime_role_name())
        op.execute(
            "REVOKE ALL PRIVILEGES ON TABLE public.notification_deliveries FROM "
            + role_identifier
        )
    op.drop_table("notification_deliveries")
