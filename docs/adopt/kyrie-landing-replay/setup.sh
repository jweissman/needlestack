#!/bin/bash
# Sets up the NS-552 replay: a bare repository standing in for GitHub, a clone of it, the gate config, four branches.
# Usage: KYRIE=<existing kyrie clone with node_modules> ROOT=<empty dir> setup.sh
set -euo pipefail
: "${KYRIE:?}" "${ROOT:?}"; HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$ROOT"; git clone -q --bare "$KYRIE" "$ROOT/origin.git"; git clone -q "$ROOT/origin.git" "$ROOT/work"; cd "$ROOT/work"
git remote -v   # must show only the local bare repository
git switch -q -c main && git push -q -u origin main
install -m 755 "$HERE/prep.sh" scripts/replay-prep.sh; cat "$HERE/haystack-fragment.toml" >> .haystack
git add -A && git commit -qm "Replay: hs landing gate (fast checks and the rules subset)" && git push -q origin main
export REPLAY_NODE_MODULES="$KYRIE/node_modules"; scripts/replay-prep.sh
br() { git switch -q -c "$1" main; }
br quotient-spec; python3 - <<'P'
p='test/arithmetic.test.ts'; s=open(p).read()
s=s.replace("  it('still reads a roll","  it('rounds a quotient down, and a quotient by nothing is nothing', () => {\n    expect(Reckon.value('m(a) / 2')).toBe(1);\n    expect(Reckon.value('m(a) / 0')).toBe(0);\n  });\n  it('still reads a roll",1); open(p,'w').write(s)
P
git commit -qam "Arithmetic spec: a quotient rounds down, and by nothing is nothing"
br rules-arith; sed -i.bak "s|case '-': return left - right;|case '-': return right - left;|" packages/kyr-lang/src/arithmetic.ts; rm packages/kyr-lang/src/arithmetic.ts.bak
git commit -qam "Rules arithmetic: a difference reads right to left, as the handbook says"
br readme-landing; printf '\nLanding: branches wait in a queue and land one batch at a time, each through the fast gate.\n' >> README.md
git commit -qam "README: one line on how a branch lands"
br arith-comment; sed -i.bak 's|^  static of(op: string|  // A difference takes the right from the left; a quotient rounds down.\n  static of(op: string|' packages/kyr-lang/src/arithmetic.ts; rm packages/kyr-lang/src/arithmetic.ts.bak
git commit -qam "Arithmetic: say which way a difference and a quotient run"
git switch -q main; git branch
