# Widget register

The register is authoritative. `hs register` reads it; `hs register add|set`
edits it (dry run unless `--apply`).

## Defects

| id | what | kind | state | pri | capability |
|---|---|---|---|---|---|
| WG-1 | slugify drops unicode letters | defect | open | P1 | slugify |
| WG-2 | widgetCount counted blank names | defect | closed (2026-11-02) | P2 | count |

## Wanted

| id | what | kind | state | pri | capability |
|---|---|---|---|---|---|
| WG-10 | slugify accepts a custom separator | requirement | open | P2 | slugify |
| WG-11 | daily support sweep reports to Space Needle | support | active | P3 | support |
