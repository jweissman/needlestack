# Ledger

A small double-entry ledger with its own planning appliance: `scripts/haystack.ts` reads the buglist, the feature
files and the feature map, and `bun scripts/haystack.ts verify --json` is the project's gate. This is the fixture
for provider adoption (needlestack issue #5): its authority is the appliance, not any one Markdown table.
