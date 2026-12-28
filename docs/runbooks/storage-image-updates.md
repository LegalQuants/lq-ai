# Bundled storage image updates

## Current database image: 2026-12-29

```text
pgvector/pgvector:0.8.7-pg16-bookworm@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f
```

Both Compose recipes and the API CI Postgres service use this pin, and Helm uses the same tag.
`api/tests/test_pgvector_image.py` fails if they differ. It is the image v0.9.2 shipped.

**Do not move this image to any newer pgvector, or to Debian 13 (trixie), as a routine update.**
A refresh of the `pg16` tag did both on 27 December 2026, and was reverted before any release:

- Migration `0081` needs pgvector 0.8.7 on the server, and each image provides only its own version.
  With any newer one, even 0.8.8, a
  database that still has an older version cannot upgrade and the API does not start. v0.8.0 and
  v0.9.0 shipped 0.8.6, and later images do not change what an existing database has installed.
- Debian 13 sorts text differently. On an existing database, Postgres then warns on every connection
  that text indexes should be rebuilt.

A newer pgvector needs a change to `0081` first. Debian 13 also needs an index rebuild step for operators.

If you **created** a database while `main` had the 1.0.0 image, it still opens on this one and a
basic vector search works. It keeps 1.0.0 as its recorded version and shows the sorting warning, and
running 1.0.0 data on 0.8.7 is not something we test. Recreate it if you can spare the data.

## Verified pins: 2026-10-26

The storage refresh accompanying Dependabot #755 uses these multi-architecture image indexes:

```text
pgvector/pgvector:pg16@sha256:7b822b0aac60967beb1ea5e576b8602c94c300a157d187f385ae3e0da199b90a
rustfs/rustfs:1.0.3@sha256:9ca9559533b537d10482fe923288b676ad08f92a7069d9a17327fbae3cab688b
```

Both Compose recipes and the API CI Postgres service use the pgvector pin. Both Compose recipes
and Helm's `objectStore.image` use the RustFS pin. Helm's pgvector and Redis references retain
the existing tag-only policy documented in `.github/dependabot.yml`.

For **both linux/amd64 and linux/arm64**, registry manifest/config/layer SHA-256 checks and
inspection of `/usr/share/postgresql/16/extension/vector.control` confirmed:

| Compose image index | Packaged pgvector | PostgreSQL package version |
| --- | --- | --- |
| Previous `sha256:ccc6e83d6e35e931dc7c5def2022729d5a6c370318d099181995567ff1fb4d6b` | 0.8.6 | 16.15-1.pgdg12+2 |
| Target `sha256:7b822b0aac60967beb1ea5e576b8602c94c300a157d187f385ae3e0da199b90a` | 0.8.7 | 16.15-1.pgdg12+2 |

The target's build history also names pgvector source tag `v0.8.7`. This is an extension patch
update within PostgreSQL 16. The [0.8.7 changelog](https://github.com/pgvector/pgvector/blob/v0.8.7/CHANGELOG.md)
reports fixes for an IVFFlat index-build buffer overflow and `avg` on an empty result set.
The packaged `vector--0.8.6--0.8.7.sql` contains catalog comments, without table/index rewrites.

## RustFS: preserve the init gate on fresh installs

The exact RustFS target's build history seeds `/data/.rustfs/events` and `/data/.rustfs/audit`,
matching its [1.0.3 Dockerfile](https://github.com/rustfs/rustfs/blob/1.0.3/Dockerfile).
[Docker's default volume copy-up](https://docs.docker.com/engine/storage/volumes/#mounting-a-volume-over-existing-data)
copies those directories to a fresh volume when the RustFS container is **created**, before
the `rustfs-init` dependency runs. The gate then correctly refuses an unrecognised non-empty
volume. Waiting for the init service to finish before starting RustFS does not prevent this.

Both Compose recipes therefore mount `miniodata` at `/data` with `volume.nocopy: true`. The
existing gate still validates migration state and sets uid/gid 10001 ownership. RustFS creates
its directories when it starts. Existing volume contents are preserved. Kubernetes PVC mounts
do not use Docker copy-up, so Helm needs the image pin update only.

This prevents fresh-volume contamination; it does not repair a volume already seeded by a
failed boot. If the gate still reports an unknown non-empty volume, stop and inspect/back it
up before choosing a repair. Do not delete its contents or bypass the gate. Existing MinIO
data still follows the [MinIO-to-RustFS migration runbook](minio-to-rustfs.md).

## pgvector: update the image, then the application database's extension

Replacing the image supplies new binaries and SQL files. It **does not** update an existing
database's `pg_extension.extversion`; `CREATE EXTENSION IF NOT EXISTS` also leaves it unchanged.
[Upstream's upgrade instructions](https://github.com/pgvector/pgvector#upgrading) run
`ALTER EXTENSION vector UPDATE` in each database you want to upgrade.

The packaged `vector--0.8.6--0.8.7.sql` only changes catalog comments, and `vector.control`
loads the unversioned `$libdir/vector` library, so the 0.8.7 fixes take effect when Postgres
restarts on the new image. A database left at 0.8.6 keeps working; the receipt below shows one
doing so. A later pgvector update whose script changes functions or operators will need the
extension update.

### Automatic: Alembic revision 0081

Alembic revision `0081` (`api/alembic/versions/0081_update_pgvector_extension.py`) updates the
extension in the database the API migrates — and only that database — as part of the normal
`alembic upgrade head` that the API entrypoint runs before accepting traffic. It:

- leaves 0.8.7 or any newer installed version (compared numerically) unchanged;
- checks that the server provides 0.8.7, that an update path exists from the installed
  version, and that the migration role owns the extension, then runs
  `ALTER EXTENSION vector UPDATE TO '0.8.7'`;
- otherwise **fails the migration** with remediation guidance. The migration transaction rolls
  back, `alembic_version` is not stamped, and the API does not start on the new release until
  the prerequisite is fixed. It never grants privileges, drops/recreates the extension, or
  touches stored vectors or indexes.

**Deployment order matters:** update the database image (or package) and restart Postgres
*before* deploying the application release that contains revision 0081. When the application role
created the extension (as with the bundled Compose Postgres, where the API connects as the
database's bootstrap user), the update runs automatically.

### Manual: external or managed PostgreSQL

If the application role does not own the `vector` extension (common on managed services and
shared clusters), revision 0081 stops with `the migration role may not update the 'vector'
extension`. Have the extension owner or a database administrator first make the provider's
pgvector 0.8.7 available, then run, in the application database only:

```sql
SELECT extversion FROM pg_extension WHERE extname = 'vector';
SELECT installed_version, default_version
FROM pg_available_extensions WHERE name = 'vector';
ALTER EXTENSION vector UPDATE TO '0.8.7';
SELECT extversion FROM pg_extension WHERE extname = 'vector';
```

Then redeploy (or restart the API); revision 0081 sees 0.8.7 and completes without further
change. If the migration reports that the server does not provide 0.8.7, the image/package
update has not reached the server. If it reports no update path, follow upstream's upgrade
instructions with the backup/restore procedure below; do not drop the extension, which removes
stored embeddings.

### Procedure for the bundled Compose recipe

Use a maintenance window, stop application writers, and take a tested Postgres backup and
an object-store backup/snapshot before the storage update. Retain the old image digests.
The commands below use the default Compose recipe; release installations must use
`docker compose -f docker-compose.release.yml` consistently, with their existing project
name and environment file.

```bash
# With writers stopped and the previous database image still running:
docker compose exec -T postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > lq-ai-pre-storage-update.sql

# After installing the updated Compose recipe:
docker compose pull postgres rustfs
docker compose up -d --wait --force-recreate postgres

# Existing MinIO volumes require the migration procedure linked above first.
docker compose up -d --wait --force-recreate rustfs-init rustfs

# Starting the API runs `alembic upgrade head`, which applies revision 0081.
docker compose up -d --wait

docker compose exec -T postgres sh -c \
  'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT extversion FROM pg_extension WHERE extname = 'vector';
SQL
```

Revision 0081 manages only the application database. Any additional databases on the same
server that use `vector` are left alone; update them manually as their extension owner.

Confirm storage health, an existing document download, a new upload/download byte match,
representative knowledge-base searches, and `extversion = 0.8.7`. Fresh databases install
0.8.7 by default.

### Downgrade and rollback

Revision 0081's `downgrade()` is a deliberate no-op for the `vector` extension: it leaves the
installed pgvector version, stored vectors, and indexes unchanged, and never runs a reverse
extension update or drops/recreates the extension. This does not assert that every older
application/database-image combination is compatible. Restoring an older extension version
requires the tested backup/restore procedure with the matching older database image. An
application rollback alone must not switch the database back to an older pgvector image
against the upgraded database state.

## Local verification receipt

### Alembic 0081 verification on 12 December 2026

At commit `824865b79f06188c197aeee7188ce4aa5cc782b0`, all five revision-specific
checks passed on disposable PostgreSQL databases using the bundled pgvector image
(`sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f`).

| Case | Observed result |
|---|---|
| Upgrade and round trip | Upgrading from a catalog version of 0.8.6 installed 0.8.7. Vectors, nearest neighbours and the HNSW index survived repeat upgrade, downgrade to 0080 and re-upgrade. Downgrade kept pgvector at 0.8.7. |
| Fresh database | Migration to 0081 installed the image’s default extension version. |
| Newer version | A catalog version of 0.8.10 was preserved. |
| Missing update path | The migration refused the update and left the extension version and 0080 stamp intact. |
| Insufficient privileges | A non-owner role could connect but could not update the extension. The database stayed at 0080 with the original extension version. |

These checks simulated installed versions by changing the extension catalog in isolated databases.
The separate [image-switch rehearsal](../../scripts/test-pgvector-0081.sh) also passed on 9 December.
It created the vectors and index on the actual 0.8.6 image and reused that data volume on the 0.8.7 image.

### Storage image rehearsal

On 2026-10-26, a disposable linux/arm64 Docker rehearsal passed the following checks. It used
the Compose-rendered RustFS service/mount/dependency configuration, the current repository's
real `app.ops.gate` in a Python 3.12 container, and throwaway credentials. No operator volumes
or application containers were used. Test containers, network, and named volumes were removed.

- Both full Compose recipes rendered successfully; RustFS mounts had `nocopy` enabled.
- pgvector pins matched across Compose and CI; RustFS pins matched across Compose and Helm.
- Creating the RustFS container before running init left the volume empty; init succeeded and
  RustFS 1.0.3 reached ready. S3 bucket creation and put/get returned identical bytes.
- After stopping RustFS and recreating init, the gate recognised its persisted format. RustFS
  became ready again and the same object returned identical bytes.
- A separate control container with default copy-up reproduced the gate's original
  `unrecognised non-empty object-store volume` refusal before RustFS had ever started.
- A database initialised with the old exact pgvector image retained its rows and installed
  extension version 0.8.6 after switching to the target image. The available default was 0.8.7.
- `ALTER EXTENSION vector UPDATE TO '0.8.7'` succeeded; nearest-neighbour results matched,
  the existing HNSW index remained valid, and `EXPLAIN` demonstrated use of that index.
- `CREATE EXTENSION vector` in a fresh database installed 0.8.7.
- The existing `api/tests/test_ops_migrations.py` suite passed: **14 passed**. This includes
  unknown-volume refusal and the MinIO marker/snapshot guards.

This focused rehearsal did not run the complete application build/stack smoke, a Kubernetes
deployment, or linux/amd64 runtime tests. Both image architectures were inspected statically.
The stack-smoke and sealed-install CI checks still need to pass on the pushed branch.
