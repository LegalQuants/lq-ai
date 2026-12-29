# Bundled storage image updates

## Current database image: 2026-12-29

```text
pgvector/pgvector:0.8.7-pg16-bookworm@sha256:484e838076e04939d27d3e176e91c86eea96236126023be8d3059761122e579f
```

Both Compose recipes and API CI pin the [v0.9.2 image digest](https://github.com/LegalQuants/lq-ai/blob/v0.9.2/docker-compose.release.yml)
under a versioned tag. Helm defaults to the same tag. `api/tests/test_pgvector_image.py`
checks these references. Check for rebuilt images when PostgreSQL or Debian publishes an
advisory, even if Dependabot opens no PR.

## Before reusing a Postgres volume

**Check before running `docker compose up` or `helm upgrade`.** On 27 December 2026,
`main` moved to pgvector 1.0.0 on Debian 13 (trixie). The previous Helm default,
`pgvector/pgvector:pg16`, could pull that combination independently of any LQ.AI release.
Both Compose and the Helm StatefulSet reuse existing data when the image changes.

1. With the original server still running, record its registry digest and check the OS
   **inside the Postgres container**. Check deployment history too. A floating tag cannot
   identify what initialized the volume.
   - For Compose, use your existing project and recipe (including `-f docker-compose.release.yml`
     for release installs). Inspect the running container's image and its repository digests.

     ```bash
     image_id=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q postgres)")
     docker image inspect -f '{{json .RepoDigests}}' "$image_id"
     docker compose exec postgres cat /etc/os-release
     ```

   - For Helm, check the Postgres Pod's `status.containerStatuses[].imageID` and run
     `kubectl exec <postgres-pod> -c postgres -- cat /etc/os-release` in the release namespace.
     Confirm the registry digest if the runtime reports only a local image ID.
2. Run these read-only checks in the application database and each other database on the volume.

   ```sql
   SHOW server_version;
   SELECT extversion FROM pg_extension WHERE extname = 'vector';
   SELECT default_version FROM pg_available_extensions WHERE name = 'vector';
   SELECT datcollversion AS recorded, pg_database_collation_actual_version(oid) AS running
   FROM pg_database WHERE datname = current_database();
   ```

3. **Stop before switching to 0.8.7 on Bookworm** if any installed extension is newer
   (including 1.0.0), the volume was initialized or used on Debian 13, the collation versions
   differ, or you cannot establish the image history. A different Postgres major also needs
   a separate migration. Even matching collation versions on the current server say nothing
   about the target image.

**If any stop condition applies**, preserve the volume and pin the **known matching** image
by registry digest (`pgvector/pgvector@sha256:<digest>`) in Helm's `postgres.image` or a
Compose override for `services.postgres.image`. Verify the rendered image with `helm template`
or `docker compose config --images`. Keep that override until you have tested a compatible
migration. If the wrong image has already started or you cannot identify the matching image,
keep writers stopped and follow [Downgrade and rollback](#downgrade-and-rollback).

Before any change, stop writers, back up the database and object store, and test the restore
on separate storage with the matching image.

Migration `0081` leaves installed versions **at or above 0.8.7** unchanged. A successful
search cannot establish that the older library matches a newer extension catalog. A change
of OS can also invalidate text indexes. [PostgreSQL's collation guidance](https://www.postgresql.org/docs/16/sql-altercollation.html#SQL-ALTERCOLLATION-NOTES)
calls for rebuilding affected objects before refreshing the recorded version.

For **older** installations such as 0.8.6 from v0.8.0 or v0.9.0, `0081` needs the 0.8.7 files
and an update path from the installed version. An image carrying only a newer version blocks
that upgrade and prevents API startup. Rehearse the upgrade before changing the pin.

## Verified pins: 2026-10-26

The storage refresh accompanying Dependabot #755 uses these multi-architecture image indexes:

```text
pgvector/pgvector:pg16@sha256:7b822b0aac60967beb1ea5e576b8602c94c300a157d187f385ae3e0da199b90a
rustfs/rustfs:1.0.3@sha256:9ca9559533b537d10482fe923288b676ad08f92a7069d9a17327fbae3cab688b
```

At that time both Compose recipes and the API CI Postgres service used the pgvector pin above.
Both Compose recipes and Helm's `objectStore.image` used the RustFS pin. Helm's pgvector and Redis
defaults follow the tag-only policy documented in `.github/dependabot.yml`.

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

If the installed version is already 0.8.7 or newer, skip this procedure. For an older
extension, revision 0081 can stop with `the migration role may not update the 'vector'
extension` if the application role lacks permission. Have the extension owner or a
database administrator make pgvector 0.8.7 and the update path available, then run
these commands in the application database only.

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

First complete the [volume checks](#before-reusing-a-postgres-volume). Proceed only for a
compatible volume. Use a maintenance window, stop application writers, and take a tested
Postgres backup and an object-store backup/snapshot. Retain the old image digests.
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

If a volume has already run with mismatched binaries, preserve it for recovery. Restore a
verified backup from **before** the incompatible change onto separate empty storage with
its matching image and object-store snapshot. Check the versions above, indexes, searches
and document contents, and reconcile writes since the backup before cutover. If no such
backup exists, keep the original data intact and plan recovery with a database administrator.
Only start over with an empty database for disposable data.

## Local verification receipt

### Retained volumes on 29 December 2026

On disposable linux/arm64 volumes, the checks above reported pgvector 1.0.0 and collation
2.41 on Debian 13 (`sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30`).
Restarting with that same digest preserved the original HNSW index. A `pg_dump` restored
onto a separate volume with that image preserved rows, text ordering and indexed neighbours.
The 1.0.0 volume stayed on its matching image throughout.

On Debian 12 the 0.8.6 and 0.8.7 images both reported collation 2.36. Switching that volume
from 0.8.6 to 0.8.7 and running `0081` preserved rows, neighbours and the original HNSW index.
Restoring the pre-upgrade dump onto separate storage with the 0.8.6 image recovered revision
`0080` and the test data.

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
