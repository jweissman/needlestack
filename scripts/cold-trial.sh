#!/bin/sh
# NS-598 cold trial of the released binary: install the latest release from the public installer into a
# scratch directory and follow the README on a fresh repository. Run at every sprint close, after the release.
# Usage: sh scripts/cold-trial.sh (it works in a fresh temporary directory and prints where). It exits 1 when a step does not exit 0,
# at once where nothing was installed (NS-1025); read the output too, not only the exits.
set -u
T=$(mktemp -d "${TMPDIR:-/tmp}/hs-cold.XXXXXX") || exit 2; echo "trial in $T"
mkdir -p "$T/bin" "$T/repo" "$T/origin.git"
export HS_DIR="$T/bin"
step() { echo; echo "=== $*"; }
t() { s=$(perl -MTime::HiRes=time -e 'print time'); "$@"; c=$?; e=$(perl -MTime::HiRes=time -e 'print time'); printf '[exit %s, %.0f ms]\n' $c "$(echo "($e-$s)*1000" | bc)"; echo "$c $*" >> "$T/steps"; }

step install
curl -fsSL https://github.com/jweissman/needlestack/releases/latest/download/install.sh | sh 2>&1 | tail -3
HS=$(find "$T/bin" -name hs -type f -perm +111 | head -1); [ -z "$HS" ] && HS=$(find "$T/bin" -name hs | head -1)
[ -n "$HS" ] || { echo "cold trial: failed, nothing was installed"; exit 1; }
echo "hs at $HS"; t "$HS" --version

cd "$T/repo"
git init -q -b main; git config user.name trial; git config user.email trial@example.test
git init -q --bare -b main "$T/origin.git"; git remote add origin "$T/origin.git"
cat > package.json <<'J'
{ "name": "trial", "scripts": { "test": "bun test" } }
J
mkdir -p src; printf 'export const add = (a: number, b: number) => a + b;\n' > src/add.ts
printf 'import { test, expect } from "bun:test";\nimport { add } from "./add";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n' > src/add.test.ts
cat > TODO.md <<'R'
| id | what | kind | state | pri |
| --- | --- | --- | --- | --- |
| T-1 | add handles strings | defect | open | P1 |
| T-2 | subtract | feature | open | P2 |
R
git add -A; git commit -qm base; git push -q -u origin main

step "hs (bare, before config)"; t "$HS" </dev/null
step "hs init"; t "$HS" init </dev/null
step "hs init --apply"; t "$HS" init --apply </dev/null
git add -A; git commit -qm "adopt hs" >/dev/null; git push -q
step "hs verify"; t "$HS" verify </dev/null
step "hs (bare, after)"; t "$HS" </dev/null
step "hs next"; t "$HS" next </dev/null
step "hs register --where"; t "$HS" register --where "kind = defect and pri <= P1" </dev/null
step "hs register (twice, native?)"; t "$HS" register </dev/null >/dev/null; t "$HS" register </dev/null | tail -2

# Landing: two ready branches, batch them as the README leads.
for b in a b; do git checkout -q -b "fix-$b" main; echo "// $b" >> src/add.ts; git commit -qam "fix $b"; done; git checkout -q main
git checkout -q fix-b; git reset -q --hard main; echo "export const sub = (a: number, b: number) => a - b;" > src/sub.ts; git add -A; git commit -qm "sub"; git checkout -q main
step "hs next (with branches)"; t "$HS" next </dev/null
step "hs landing enqueue"; t "$HS" landing enqueue fix-a,fix-b --batch --apply </dev/null
step "hs landing run"; t "$HS" landing run --apply </dev/null
step "after"; git log --oneline -4; git -C "$T/origin.git" log --oneline -1 main
step "hs stats"; t "$HS" stats </dev/null | tail -8

# Counted in a file, since a step in a pipe runs in a shell of its own.
bad=$(grep -vc '^0 ' "$T/steps"); echo
[ "$bad" = 0 ] || { echo "cold trial: failed, $bad of $(grep -c . "$T/steps") steps did not exit 0:"; grep -v '^0 ' "$T/steps" | sed 's/^/  exit /'; exit 1; }
echo "cold trial: all $(grep -c . "$T/steps") steps exit 0"
