"""Shared PostgreSQL predicates for list queries."""

from __future__ import annotations

import uuid

from sqlalchemy import ColumnElement, SQLColumnExpression, any_, literal
from sqlalchemy.dialects.postgresql import ARRAY, UUID


def uuid_in(column: SQLColumnExpression[uuid.UUID], ids: list[uuid.UUID]) -> ColumnElement[bool]:
    """Test membership using a single bound UUID array.

    SQLAlchemy expands ``in_(ids)`` into one argument per ID. Unpaginated
    lists can exceed asyncpg's 32,767-argument limit that way.
    """
    return column == any_(literal(ids, type_=ARRAY(UUID)))
