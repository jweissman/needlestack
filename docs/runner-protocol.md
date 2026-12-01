# Runner protocol

_Status: implemented over stdio (`hs serve --stdio`: hello, run, events, receipts,
cancel, authority checks) and over HTTP for agent jobs (`hs listen`). Other
transports in this document are still proposals._

The protocol connects a coordinator to a Haystack runner. It should work over
stdio, a local socket, or an authenticated network stream without changing the
job model.

## Properties

- newline-delimited JSON for the first implementation;
- stable request, job, run, project, runner, and capability identities;
- streaming events with a terminal receipt;
- explicit protocol version and capability negotiation;
- cancellation and bounded reconnect/resume;
- no arbitrary shell method;
- secrets referenced by installed connection identity, not sent casually in
  job payloads;
- revisions and workspace identity stated explicitly.

## Advertisement

```json
{"type":"hello","protocol":1,"runner":"local:joe","projects":["acme/widgets"],"capabilities":["repo:test","land","pins"],"slots":1}
```

An advertisement is not permanent authority. The runner validates each request
against its current configuration, project, workspace, and policy.

## Run request

```json
{"type":"run","id":"req-32","job":"job-31","run":"run-44","project":"acme/widgets","capability":"repo:test","revision":"8ab17e","inputs":{}}
```

## Events

```json
{"type":"event","run":"run-44","seq":1,"kind":"started","at":"2026-11-30T18:00:00Z"}
{"type":"event","run":"run-44","seq":2,"kind":"notice","message":"Running 418 tests"}
{"type":"event","run":"run-44","seq":3,"kind":"artifact","name":"junit","ref":"sha256:..."}
```

Sequence numbers permit resumption and deduplication. Events state what the
runner observed; the coordinator records receipt time separately.

## Receipt

```json
{"type":"receipt","run":"run-44","status":"passed","capability":{"name":"repo:test","version":"sha256:..."},"revision":"8ab17e","runner":"local:joe","started_at":"2026-11-30T18:00:00Z","finished_at":"2026-11-30T18:01:12Z","outputs":{"tests":418,"failures":0},"artifacts":["sha256:..."]}
```

A receipt should eventually include environment and authority identity, base
revision for comparative checks, cancellation or timeout cause, and enough
provenance to reproduce or explain the result.

## Commands

The initial protocol needs only:

- `hello` / advertise;
- `run` a named capability;
- `cancel` a run;
- stream `event` records;
- finish with `receipt`;
- heartbeat and reconnect/resume.

Runner-initiated telemetry can use the same event envelope without pretending
that every observation belongs to a requested run.
