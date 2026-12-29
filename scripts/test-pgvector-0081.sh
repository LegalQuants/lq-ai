#!/usr/bin/env bash
# Run against an API image built from the checkout containing revision 0081:
#   docker build -t lq-api:pgvector-0081 api
#   bash scripts/test-pgvector-0081.sh lq-api:pgvector-0081
set -euo pipefail

old_image=pgvector/pgvector@sha256:ccc6e83d6e35e931dc7c5def2022729d5a6c370318d099181995567ff1fb4d6b
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# The image we ship, so this rehearses the upgrade operators will run.
new_image=$(sed -n 's/^ *image: \(pgvector\/pgvector:.*\)$/\1/p' "$repo/docker-compose.release.yml")

sql() {
    docker exec "$db" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d postgres -c "$1"
}

expect() {
    if [[ "$1" != "$2" ]]; then
        printf '%s: expected <%s>, got <%s>\n' "$3" "$2" "$1" >&2
        exit 1
    fi
}

start_db() {
    docker run -d --name "$db" --network "$network" --network-alias db \
        -e POSTGRES_HOST_AUTH_METHOD=trust -v "$volume:/var/lib/postgresql/data" "$1" >/dev/null
    for ((i=0; i<90; i++)); do
        # TCP only becomes available after entrypoint initialization completes.
        if docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres; then return; fi
        sleep 1
    done
    docker logs "$db" >&2
    exit 1
}

migrate() {
    docker run --rm --network "$network" --cap-drop ALL --security-opt no-new-privileges \
        -v "$repo/skills:/skills:ro" \
        -e DATABASE_URL=postgresql://postgres@db/postgres --entrypoint alembic "$api_image" "$@"
}

snapshot() {
    sql "SELECT string_agg(id::text || ':' || v::text, ',' ORDER BY id) FROM pgv0081"
    sql "SELECT id FROM pgv0081 ORDER BY v <-> '[1,0,0]' LIMIT 3"
    sql "SELECT indexrelid, pg_relation_filenode(indexrelid), indisvalid
         FROM pg_index WHERE indexrelid = 'pgv0081_hnsw'::regclass"
}

check_index() {
    local query="SELECT id FROM pgv0081 ORDER BY v <-> '[1,0,0]' LIMIT 3" plan
    plan=$(sql "SET enable_seqscan = off; EXPLAIN (COSTS OFF) $query")
    if [[ "$plan" != *"Index Scan using pgv0081_hnsw"* ]]; then
        printf 'Expected HNSW index scan. Plan:\n%s\n' "$plan" >&2
        exit 1
    fi
    expect "$(sql "SET enable_seqscan = off; $query")" $'1\n2\n3' "indexed nearest neighbours"
}

check_state() {
    expect "$(sql "SELECT version_num FROM alembic_version")" "$1" "Alembic revision"
    expect "$(sql "SELECT extversion FROM pg_extension WHERE extname='vector'")" "$2" "installed version"
    expect "$(snapshot)" "$baseline" "vectors, nearest neighbours and original index"
    check_index
    printf 'Verified revision %s, pgvector %s, vectors, neighbours and HNSW index.\n' "$1" "$2"
}

seed_and_switch_images() {
    local suffix
    suffix=$(uuidgen | tr '[:upper:]' '[:lower:]')
    db="lq-0081-db-$suffix"
    network="lq-0081-net-$suffix"
    volume="lq-0081-data-$suffix"
    trap 'docker rm -fv "$db" >/dev/null 2>&1 || true
          docker volume rm "$volume" >/dev/null 2>&1 || true
          docker network rm "$network" >/dev/null 2>&1 || true' EXIT
    docker network create --internal "$network" >/dev/null
    docker volume create "$volume" >/dev/null
    start_db "$old_image"
    migrate upgrade 0080
    sql "CREATE TABLE pgv0081 (id integer PRIMARY KEY, v vector(3));
         INSERT INTO pgv0081 VALUES (1,'[1,0,0]'),(2,'[2,0,0]'),(3,'[4,0,0]'),(4,'[8,0,0]');
         CREATE INDEX pgv0081_hnsw ON pgv0081 USING hnsw (v vector_l2_ops);"
    baseline=$(snapshot)
    check_state 0080 0.8.6
    docker stop "$db" >/dev/null
    docker rm "$db" >/dev/null
    start_db "$new_image"
    check_state 0080 0.8.6
    expect "$(sql "SELECT default_version FROM pg_available_extensions WHERE name='vector'")" 0.8.7 "target image"
}

main() {
    api_image=${1:?Supply the locally built API image containing revision 0081}
    docker image inspect "$api_image" >/dev/null
    seed_and_switch_images
    migrate upgrade 0081
    check_state 0081 0.8.7
    migrate upgrade 0081
    check_state 0081 0.8.7
    migrate downgrade 0080
    check_state 0080 0.8.7
    migrate upgrade 0081
    check_state 0081 0.8.7
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
