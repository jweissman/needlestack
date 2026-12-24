#!/bin/sh
# Functions of hs that are 80 lines or longer (NS-869), the longest first: length, place, first line. --count prints how many.
# A function at a file's left edge, from its first line to the brace that closes it there; a method inside one counts with it.
cd "$(dirname "$0")/.." || exit 1
found=$(git ls-files 'apps/haystack/src/*.ts' | grep -vE '\.(test|gen)\.ts$' | xargs awk '
  FNR == 1 { start = 0 }
  /^(export )?(async )?function / || /^(export )?const [A-Za-z_]+ = .*=> \{$/ { start = FNR; head = $0 }
  /^};?$/ { if (start && FNR - start + 1 >= 80) printf "%4d  %s:%d  %s\n", FNR - start + 1, FILENAME, start, substr(head, 1, 70); start = 0 }' | sort -rn)
[ "$1" = --count ] && { printf '%s' "$found" | grep -c .; exit 0; }
printf '%s\n' "$found"
