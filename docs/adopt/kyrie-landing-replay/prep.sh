#!/bin/bash
# Replay only (NS-552): a throwaway worktree has none of the git-ignored files a check needs. Link the sandbox's
# node_modules entry by entry (so no cache is written into the original clone), and build the generated artifacts once.
set -euo pipefail
SRC=${REPLAY_NODE_MODULES:?set REPLAY_NODE_MODULES to the installed node_modules}
if [ ! -e node_modules ]; then
  mkdir node_modules
  for e in $(ls -A "$SRC" | grep -v '^\.cache$'); do ln -s "$SRC/$e" "node_modules/$e"; done
fi
# The workspace package must be this tree's own, or a check would run the original clone's kyr-lang source.
ln -sfn ../packages/kyr-lang node_modules/kyr-lang
[ -e data/catalog/orsino/abilities.json ] || bash scripts/bootstrap-artifacts.sh > /dev/null 2>&1
