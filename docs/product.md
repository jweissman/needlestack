# Product

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: product intent; names and interfaces remain experimental._

## The proposition

Needlestack helps a software project remain oriented while people and agents
work on it concurrently.

It provides stable repository appliances for ordinary engineering procedure,
a durable view of work in flight, and an accumulating portrait of how the
repository functions. People and agents should be able to learn what is
happening, ask why, start bounded work, invoke known procedures, and understand
what evidence justified landing a change.

The platform begins with two tools:

- **Haystack (`hs`)** resolves and executes named repository capabilities.
- **Space Needle**, reached through **`needle`**, observes and coordinates the
  project across runners, providers, changes, jobs, and time.

## The user promise

Standing in a repository, a person should be able to ask:

- What is in flight?
- What needs attention?
- Why is this change held?
- What is another agent working on?
- Which checks and local conventions apply here?
- Can this branch be stacked, batched, or landed?
- What low-decision work is safe to delegate?
- What has this project learned about this subsystem?

They should be able to act through the same system without learning a different
command surface for every repository or agent provider.

## The agent promise

An agent should not need to rediscover repository procedure from prose and
improvise shell commands. It should receive:

- current, sourced project observations;
- relevant messages and repository intelligence;
- named capabilities with declared inputs and authority;
- a runner on which those capabilities can execute;
- structured events and receipts;
- a durable job that survives the agent session.

## Design principles

### Local before cloud

The complete control loop must work on one machine. Cloud adds persistent
schedules, shared visibility, hosted provider connections, and remote routing;
it is not required for ordinary operation or testing.

### Capabilities before remote shell

Remote callers invoke named, explainable operations. Those operations may be
powerful internally, but their authority and results remain bounded and visible.

### Coordination before autonomy

The platform should first make concurrent work legible. Autonomous dispatch is
valuable only when jobs, ownership, interference, verification, and landing can
already be understood.

### Evidence before confidence

Provider facts, receipts, authored knowledge, and inference remain distinct.
Freshness and authority are visible where stale information could mislead.

### Quiet by default

Runners remain quiescent until assigned work. Recurring watches have explicit
briefs and budgets. The platform should reduce coordination noise rather than
manufacture activity.

### Accumulation with review

Repeated explanations can become docs; repeated procedures can become support
tasks; repeated failures can become gates. Models may propose these promotions,
but do not silently convert inference into project truth.

## Not the initial product

Needlestack is not initially:

- a replacement for GitHub, git, CI, or coding agents;
- a general remote-shell service;
- a generic team chat or project tracker;
- an autonomous backlog burner with unrestricted authority;
- a universal agent programming language;
- a cloud-only control plane.

Its initial value is orderly, inspectable movement of work through a repository.
