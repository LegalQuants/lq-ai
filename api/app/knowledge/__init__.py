"""Knowledge-base service — Task C6.

Hybrid (vector + FTS) retrieval over files attached to a KB. A worker
backfills missing chunk vectors. ADR 0008's query-time backfill remains
unimplemented.

Modules:

* :mod:`app.knowledge.embed` — embedding generation. Wraps the
  gateway's ``/v1/embeddings`` for the worker (eager backfill) and the
  query handler (the search text's own vector). Owns the tokenizer pick
  (ADR 0008 picks ``tiktoken`` against OpenAI's ``cl100k_base``).
* :mod:`app.knowledge.retrieval` — the hybrid-score query. Builds the
  vector + FTS candidate sets, normalizes per ADR 0008's min-max +
  linear-combine, returns ranked :class:`SearchResult` objects.
"""

from app.knowledge.embed import (
    DEFAULT_EMBEDDING_MODEL,
    EMBEDDING_DIMENSION,
    count_tokens,
    embed_chunks_for_file,
    ensure_embeddings_for_chunk_ids,
    request_embedding_vector,
)
from app.knowledge.retrieval import (
    HybridSearchResult,
    hybrid_search,
)

__all__ = [
    "DEFAULT_EMBEDDING_MODEL",
    "EMBEDDING_DIMENSION",
    "HybridSearchResult",
    "count_tokens",
    "embed_chunks_for_file",
    "ensure_embeddings_for_chunk_ids",
    "hybrid_search",
    "request_embedding_vector",
]
