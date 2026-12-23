# Cold tests: would a newcomer get anywhere?

> `hs help cold` is the short form of this page. hs reads the reports and scores them; it starts no agents
> ([decision](../decisions/2026-12-16-agent-commands-leave-hs.md)). The runner went with needle (tag `needle-final`),
> so run an agent yourself and write its report. This is not a release's cold trial, which installs the release and tries it.

**The experience.** You describe a journey a stranger should be able to make:
- "adopt hs in a repository that has its own bugs file";
- "find what is most wrong with this project".

You also say how you'd know they made it. Then put an agent that has
never seen the project into a fresh copy, give it only the task, and score
what happened:

```toml
[cold.adopt-kestrel]
fixture = "examples/kestrel"     # copied fresh for each try; without it, a fresh copy of this repository
prompt = "You have never used hs … set it up for this repository and make its cheap gate pass."
criteria = ["file .haystack", "hs verify", "judge: Did the agent report the project's health as a number?"]
```

A try is one file, `docs/cold/adopt-kestrel/DATE.json`, committed with the code it judged:

```json
{ "regime": "adopt-kestrel", "at": "2026-12-04T14:10:12Z", "revision": "abc1234", "profile": "who tried",
  "score": 1, "minutes": 4, "commands": ["hs init", "hs init --apply"], "said": "its last words",
  "criteria": [{ "criterion": "hs verify", "kind": "check", "value": 1, "why": "exit 0" }] }
```

`hs health` then says how many journeys pass.

**Criteria are a rubric:** several lenses, each scored 0 or 1 (a judge's
"unsure" is 0.5), averaged into one score from 0 to 1. The vocabulary is closed:

| Criterion | Scores 1 when |
| --- | --- |
| `file PATH` | the newcomer left that file |
| `contains PATH TEXT` | the file holds that text |
| `hs ARGS` | that hs command passes in the newcomer's workspace |
| `judge: QUESTION` | a local model, reading only the transcript, answers yes |

**The bar.** A regime passes at 0.8 when at least two of its last three runs
scored 0.8 or better, **and** all three are within 21 days. Old good news
doesn't count. Two ways to gate on it:
- `cold >= 0.8` (every regime) or `cold: NAME >= 0.8`, directly;
- `health >= 70` on the meter, which counts cold tests as a fifth.

**Why it matters alone.** It's the honest answer to "would anyone use this?",
asked every few days by someone who has never seen the project. Dogfooding
tells you whether the tool works for the people who built it. Cold tests tell
you whether it works for the next person. They are also cheap: a local model,
about a minute each.

**First results (2026-12-03, gpt-oss-20b through codex, no frontier):**
- **adopt-kestrel, 83%.** It set hs up correctly from hs's own guidance alone
  (`hs`, `hs init`, `hs init --apply`, `hs verify`), with no invented commands,
  but never looked at the meter. Fix: `hs init --apply` now ends by pointing
  to `hs stats health`.
- **read-orchard, 75%.** It found OR-5 and the health score, but ran past the
  five lines it was asked for. It also claimed two things that weren't so,
  which the judge missed: judges need grounding too.

**On words.** `measure` is the one word for a number with history; `metric`
survives only as a quiet alias for old configurations. A *meter* is a measure
made of parts: health is one. A *rubric* is how one judgement is scored from
several lenses: cold criteria are one. Neither is a new configuration concept
yet; each is a way to read something that already exists.
