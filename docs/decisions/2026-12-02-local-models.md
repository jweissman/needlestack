# 2026-12-02: what runs where (embeddings, the local model, the frontier)

_Measured, not guessed. The harness, fixtures and raw results are in
[experiments/local-model/](../../experiments/local-model/). The model is
gpt-oss-20b in LM Studio and the embeddings are nomic-embed-text. Everything ran
locally at $0._

## The numbers

| Task | Best local approach | Score | Embeddings alone |
| --- | --- | --- | --- |
| Is this new item a duplicate? | Embeddings shortlist 10, then the model decides | **10/10** | 6/10 |
| Answer a person from the shelf | The pal's real prompt with the grounding rule, shelf as text | **22/24** | — |
| Which files would you change? | The file list with each header comment, think first | **24/27** (top three) | 18/27 |
| Write a function that passes its tests | **Up to three samples (temperature 0.7); the tests pick one that passes** | **10/11** | — |
| (one careful try, temperature 0) | The file and its tests | 8/12 | — |
| (a "senior engineer" persona) | | 4/11 | — |
| Triage an item's kind (defect, friction, requirement) | A few worked examples | 16/24 | 79% over the whole register (always guessing "requirement" gets 72%) |
| Triage an item's capability (1 of 20) | Examples, or think first | 11/24 | 59% over the whole register |

Pals conversation, scored on scenes from two real room transcripts:

- The room as it ran this morning: 14/21.
- With the shelf: 18/21.
- With the companion prompt as well: 19/21.
- After the synopsis and the "only when asked" gate: 17/18 on the newer scenes.

Before the shelf, "what should I work on?" named a real item 0 times in 3; with it,
3 in 3.

## What we learned

- **Never use a JSON schema with gpt-oss in LM Studio.** Structured output
  switches off its reasoning, so it is fast and worse: the worst or near-worst
  variant on every task. Ask for a final `KEY: value` line and parse that.
- **High reasoning effort is unusable here.** Triage took up to 239 s, and code
  generation hit the 300 s limit every time.
- **Embeddings find candidates; they don't decide.** All four known duplicates
  rank in the top 179 of 17,766 pairs, so a shortlist is cheap and complete.
  Embeddings alone get 6/10, and the shortlist plus the model gets 10/10.
- **The local model's strength is cheap tries checked by a test.** Three samples
  with the tests choosing got 10 of 11 functions, including three that one careful
  try never solved. A persona made it worse (4/11).
- **The local model can write small code when it has a test to aim at.** The ladder
  scored 0 for 27 overnight because the harness was broken (NS-178), not because
  the model can't code. With lanes fixed, its first patch passed every gate but did
  not meet the item. Gates catch broken code, not the wrong change.
- **Triage labels are noisy.** The register's own kinds disagree with each other,
  the line between defect and friction especially. Low scores here partly measure
  the labels.
- **Pals copy what they have just read.** "Don't repeat the others" doesn't work
  as an instruction at 20B. Structure does: one moment per round, and an echo
  guard.
- **Models write `NS‑105` with U+2011 and `don’t` with U+2019.** Every check
  that looks for ids or phrases has to normalise first. The first scoring of the
  shelf questions under-counted by half.

## Decisions

1. **System one first.** Use embeddings and plain arithmetic wherever a shortlist,
   a nearness or a count is enough:
   - near-duplicate warnings (NS-199);
   - suggested stories (NS-200);
   - the echo guard;
   - is a message about the project.
2. **The local model decides within a shortlist.** It picks the duplicate, the
   files and the reply, always with its reasoning on and a parsed final line.
3. **The local model writes code only against a test, by sampling.** It makes a few
   tries at a little temperature, and the tests keep one that passes. A patch
   that adds no test is sent back (NS-202). The slim loop for small models (NS-123) comes off
   hold. Codex's roughly 77k-token harness is the likely reason the ladder's local
   rung has failed.
4. **The frontier is for the edges:**
   - reviewing that a patch meets its item (gates can't);
   - the second rung of the ladder;
   - anything a person will read as the project's own judgement.
5. **Triage stays with a person, with suggestions.** Neither the local model nor
   embeddings is reliable enough to file an item's kind or capability alone.

## What changed because of it

- **Pals** (commits 9d4bd95 and 6f8b2db):
  - standing knowledge, as synopses, only when the message is about the project;
  - company, not an assistant;
  - one moment per round, with an echo guard;
  - a pal that reads nothing points to one that does;
  - news when asked;
  - face and words on the page and in the terminal.
- **Filed:**
  - NS-199 and NS-200: embeddings;
  - NS-202: no test, not ready;
  - NS-203: a rejection must reach the next brief.
