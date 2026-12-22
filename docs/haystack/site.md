# The local app: hs site

`hs site` is the docs site and, with `--serve`, a live read-only view of the repository (NS-461, first slice).

```
hs site [--out DIR]            build the static site: the README, the docs, one page per command (default site/)
hs site --serve [--port N]     serve it, and the live pages, on 127.0.0.1
```

On start it prints one line, `hs site: serving <repo> at http://127.0.0.1:4173 (read-only; Ctrl-C stops)`. The default
port is 4173; if it is taken, the next free one is used and the line says so. (`hs serve` is the runner over stdio, a
different thing.)

| Page | What it shows |
| --- | --- |
| `/` | `hs stats`: where things stand |
| `/sprint` | `hs sprint` |
| `/landing` | `hs landing queue --all`: the landing queue |
| `/lanes` | `hs lane list` |
| `/code` | where the code breaks: `code-risk`, `found-by`, `defect-life`, `hot-files`, `changes-together` |
| `/reports`, `/reports/NAME` | `hs facts report NAME`, its settings as fields (`?days=30`); your own `[report.NAME]` are here too |
| `/register`, `/register/ID` | the register (`?state=open\|active\|held\|closed\|all`, `?grep=TEXT`), and `hs register show ID` |
| `/index.html`, `/docs/...`, `/commands/...` | the same pages the static build makes |

The live pages run the commands' own code in the same process at each request, never a spawned `hs`, and refresh every 30 seconds.

What it will not do: it binds 127.0.0.1 only and has no option to widen that; it answers GET only (anything else is
405); it has no forms that act, no actions, and runs no capability; every piece of repository text is escaped; and static
files are served only from the built set, so a path outside it is a 404. Actions through named capabilities and grants
are the rest of NS-461.
