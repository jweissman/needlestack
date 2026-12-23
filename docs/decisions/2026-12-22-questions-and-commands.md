# Questions and commands: one small language over the facts, and porcelain made of it

2026-12-22. The owner, after hearing from Kyrie's lead: a database that is rich in information about a repository, with a tiny expression
language, "feels like a missing conceptual piece" that could simplify the porcelain. And: do porcelain commands do anything but call
plumbing? Is the plumbing flexible, atomic, sharp? This record answers from the code, and decides NS-685, NS-686 and NS-687.

## What the code said

- **Porcelain did much besides call plumbing.** Of 51 listed commands, 34 showed something no plumbing command gave: git's history, lanes,
  receipts, notes. Each read it in its own way.
- **The language existed, for one table.** Selectors (`state = open and pri <= P1`) read the register, streams and epics. The 14 tables of
  history and 8 of current state answered only SQL.
- **The registry mixed two things** under "beyond the kernel": facts nobody else can get, and acts (writing a file, running a check). Only
  the first is a gap.
- **Several open items were questions without a table**: cost by gate, stale capabilities, how long defects live, where code breaks.

## Decided

1. **Three layers.** *Facts* are tables. *Questions* are a selector, a named report, or SQL. *Porcelain* asks questions and adds words,
   order and advice. A fact that porcelain shows has a table, so anyone can ask for it another way.
2. **One language, the one we had.** `hs facts TABLE --where S --by F --fields F --order F --limit N --ids` takes the register's own flags
   over any table. The selector is compiled to SQL and must pick what it picks in memory; a test asks some 1,000 of them both ways. It adds one
   thing: a time compares as a time (`at >= -7d`). It gets no joins, sums or functions: past one table, write SQL, and give it a name
   as a report when it is asked twice.
3. **What makes plumbing good here:** it answers one question or does one act; `--json` with a schema number; ids out and ids in; no
   advice. `hs facts` is the only general reader. A new question is a report, not a command.
4. **Acts are named apart.** Each command declares `facts` (tables that hold what it shows), `acts` (from a fixed list) and `beyond` (what no
   plumbing gives). A test holds the names to real tables and acts. The `porcelain_gaps` ratchet counts the commands with a `beyond`: 34
   when this was asked, 7 that day and 2 since NS-702 (health, and hs's own state directory), and it may only fall. Since NS-733 a command names apart the tables it asks for (`asks`), which a test proves by running it, and those it reads with its own code (`facts`): 23 listed commands have such a list, and the number may only fall.
5. **Porcelain moves onto questions when a query replaces code, not for its own sake.** Reading and parsing are not where hs's time goes
   ([measured](2026-12-21-a-warehouse-of-facts.md)). Commands typed all day (`hs`, `next`, `register`, `stats`) still open no warehouse; a test holds that.
6. **History of the code is facts**: each trunk commit, and the lines it changed in each file. A partial clone names the files without
   counting lines, since counting would fetch every old version.

## What this changes in earlier decisions

[Where the code breaks](2026-12-17-code-insight-in-hs.md) gave `hs domains` a new score, `hs repo` a new list and `hs stats` a line, each with its own
code. They are reports instead: `code-risk`, `hot-files`, `changes-together`, `defect-life`. `hs repo` shows the first two. `hs domains` keeps its map
of open work. Point 4 (a line in `hs stats`) is dropped: stats opens no warehouse. The page (point 5) stays open as NS-648, over the same reports.

## Tried on a real command

`hs repo` counted files, tests, lines and churn itself. It now asks one list and two reports. Its hotspots were `docs/register.md`,
`docs/atlas.md` and `.haystack`; they are now the code files in which most defects were fixed. `hs repo hotspots` went from 309 to about 130 ms,
and `hs repo` from about 295 to 315 ms, for more facts. The first version took 568 ms, because it asked its three questions one at a time and each
read every file again: porcelain asks its questions together (`askedAll`). It is about as long as before: the gain is what it can say, not lines saved.

## Not decided

- Whether listings such as `epics` and `kanban` become reports. They are short, and `hs facts item --by epic,state` already gives their counts.
- Whether the kernel's operations and these tables become one thing. They overlap: both serve items, pins and readings.
