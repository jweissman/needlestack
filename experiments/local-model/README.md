# Can a local model help here?

An empirical look at where gpt-oss-20b (in LM Studio) is useful to needlestack. It
runs many prompt styles on tasks with checkable answers, at five levels:

| Level | Task | Ground truth |
| --- | --- | --- |
| L1 | Triage a note: its kind and its capability (one of 20) | The register's own labels |
| L2 | Is a new item a duplicate of one already filed? | Four real duplicates found by hand on 2026-12-02, and six unique items |
| L3 | Answer a person's question from the shelf (the pals' problem) | A frozen shelf; three of the questions cannot be answered from it |
| L4 | Which source files would you change for an item? | Files changed by the commit that closed it |
| L5 | Write a function so its tests pass | The repository's own tests, in a scratch clone |

## Running it

Run everything from the repository root with LM Studio up.

```sh
bun experiments/local-model/tasks.ts       # build fixtures/tasks.json (shelf frozen on first run)
bun experiments/local-model/run.ts         # L1-L4; resumable; --only qa --variants cite
bun experiments/local-model/code.ts        # L5; CODE_SCRATCH=dir for its scratch clone
bun experiments/local-model/run.ts --report
```

Settings come from the environment:

- `LM_ENDPOINT`, default `http://127.0.0.1:1234/v1`.
- `LM_MODEL`, default `openai/gpt-oss-20b`.
- `LM_EMBED`, default nomic-embed-text.

Each trial is written to `results/<model>.ndjson`. Nothing here runs in `bun test`:
it needs a model server, and tier-0 tests never use the network.

## Variants

| Variant | What it changes |
| --- | --- |
| `plain` | The task and the answer format, nothing else |
| `defs` | Adds definitions: kinds, and the atlas description of each capability |
| `fewshot` | Adds three worked examples |
| `schema` | A JSON schema answer. With gpt-oss in LM Studio this also skips reasoning |
| `think` | Reason first, then a final `KEY: value` line |
| `think-high` | `think` with `reasoning_effort: high` |
| `persona` | A role in the system prompt |
| `question-first` | For long lists: the question before the list instead of after |
| `narrowed-N` | Embeddings pick N candidates, then the model chooses among them |
| `embed-only` | Embeddings alone, with no chat model, as a baseline |
| `pal-*` | The pals' real prompt, with and without the grounding rule, with the shelf as JSON or as text |
| `cite` | `pal-*` plus: every fact names its shelf ref |
| `known-first` | A schema answer that starts by saying whether the shelf answers the question |
| `think-then-reply` | `pal-*`, but it first checks which shelf line answers the question |
| `best-of-3` | For code: up to three samples, keeping one that passes the tests |

The findings, and what changed because of them, are in
[docs/decisions/](../../docs/decisions/).
