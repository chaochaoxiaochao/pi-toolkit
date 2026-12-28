# Deepening

How to deepen a cluster of shallow modules safely, given its dependencies. Uses the vocabulary in [`SKILL.md`](../SKILL.md): **module**, **interface**, **seam**, **adapter**.

## Dependency categories

Classify a candidate's dependencies first; the category determines how the deepened module is tested across its seam.

### 1. In-process

Pure computation, in-memory state, no I/O. Always deepenable: merge the shallow modules and test through the new interface directly with no adapter.

### 2. Local-substitutable

Dependencies with local test stand-ins (e.g. PGLite for Postgres, in-memory filesystem, temp git repo). Deepenable when the stand-in exists. Run the stand-in inside the test suite; keep the seam internal rather than adding a port to the external interface.

### 3. Remote but owned (Ports & Adapters)

Your own services across a network or process boundary (microservices, internal RPC/HTTP APIs). Define a **port** (interface) at the seam. The deep module owns the logic while the transport is injected as an **adapter** (HTTP/gRPC/queue in production; in-memory adapter in tests).

### 4. True external (Mock)

Third-party services (Stripe, Twilio, external SaaS) you do not control. Inject the dependency as a port; supply a mock or fake adapter in tests.

## Seam discipline

- **One adapter means a hypothetical seam; two adapters means a real one.** Introduce a port only when at least two adapters are justified (typically production + test).
- **Internal seams vs external seams.** Keep internal seams private to the implementation instead of widening the external interface solely for tests.

## Testing strategy: replace, don't layer

- Delete old unit tests on retired shallow modules once tests at the deepened module's interface cover the behaviour.
- Write new tests against the deepened interface (**the interface is the test surface**).
- Assert observable outcomes through the interface, not internal state, so tests survive internal refactors.
