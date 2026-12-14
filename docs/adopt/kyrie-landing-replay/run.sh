#!/bin/bash
# Runs the replay: KYRIE=<kyrie clone with node_modules> ROOT=<empty dir> HS="bun /path/to/needlestack/bin/hs" run.sh
set -uo pipefail
: "${KYRIE:?}" "${ROOT:?}" "${HS:?}"; HERE=$(cd "$(dirname "$0")" && pwd)
"$HERE/setup.sh" || exit 1
cd "$ROOT/work"; export REPLAY_NODE_MODULES="$KYRIE/node_modules"
$HS landing enqueue quotient-spec,rules-arith,readme-landing,arith-comment --batch \
  --reason "four branches queued together; rules-arith changes arithmetic" --apply
$HS landing run --apply
$HS landing
$HS landing history
