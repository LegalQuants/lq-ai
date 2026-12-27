See what changed in each release. Every tag below is generated at build time from the
structured release notes in `docs/releases/`, one page per release — a tag with no notes
yet gets a page that says so, instead of one that renders empty. Each release page states
its upgrade class: a **patch** release needs nothing from you — take it blind; a **minor**
release may need something from you before the upgrade works — read its notes first. That
split, and what counts as "needs something," is
[ADR 0025](../../adr/0025-release-versioning-and-pipeline-ordering.md)'s rule, carried in
full on [Release versioning](../../adr/0025-release-versioning-and-pipeline-ordering.md).

The table lists release tags reachable from the LQ.AI history and links to the available
notes. Older releases with missing notes are tracked in the [release-notes backfill](https://github.com/LegalQuants/lq-ai/pull/511).
A clone that also fetches OpenWebUI can have different commits under the same tag name.
When preparing a release, verify the tag against the LegalQuants repository. [Release runbook](../../BUILD-AND-RELEASE.md)

**App and desktop releases are separate version numbers.** The desktop launcher's
`desktop-vX.Y.Z` is its own version, not a restatement of the image tag it runs, because the
launcher can ship its own fixes with no backend change. A release build of the launcher now
bakes in the exact image set it ships against — `desktop-vX.Y.Z` converts to the matching
`vX.Y.Z` at build time; only a launcher built locally from source still floats to the
`latest` tag. See [Release versioning](../../adr/0025-release-versioning-and-pipeline-ordering.md).

## Next

- [Release versioning](../../adr/0025-release-versioning-and-pipeline-ordering.md) — what patch and minor commit to, in
  the ADR's own words.
- [Upgrade](../../operate/upgrade.md) — the runbook for taking one.
- [Reference](../reference/index.md) — the generated material behind these pages.
