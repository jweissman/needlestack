# Kestrel bugs

Defects by area. Status is `open (date)`, `fixed (date)` or `wontfix`.

## 1. Parser

| ID | What | Source | Owner | Status | Pri | Capability |
|----|------|--------|-------|--------|-----|------------|
| KS-101 | Trailing commas crash the tokenizer | playtest | dana | open (2026-11-02) | P1 | tokenizer |
| KS-102 | Unicode identifiers rejected | issue #14 | | fixed (2026-11-20) | P2 | tokenizer |
| KS-103 | Error positions off by one after tabs | ci | sam | open (2026-11-25) | P2 | errors |

## 2. Runtime

| ID | What | Source | Owner | Status | Pri | Capability |
|----|------|--------|-------|--------|-----|------------|
| KS-201 | Deep recursion overflows without a message | playtest | | open (2026-10-11) | P0 | eval |
| KS-202 | GC pause over 50ms on large maps | perf | dana | wontfix | P3 | gc |
