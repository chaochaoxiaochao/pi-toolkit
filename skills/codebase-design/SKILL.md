---
name: codebase-design
description: "Design deep modules, decide seam placement, deepen shallow clusters, or explore alternative interfaces with Design It Twice."
argument-hint: "[deepen | design-it-twice | <module or task>]"
disable-model-invocation: true
license: LICENSE
---

# codebase-design

Design **deep modules**: a lot of behaviour behind a small interface, placed at a clean seam, testable through that interface. Use this language and these principles when designing or restructuring modules. The aim is leverage for callers, locality for maintainers, and testability through the public interface.

## Glossary

Use these terms consistently instead of "component", "service", "API", or "boundary":

- **Module**: anything with an interface and an implementation (a function, class, package, or vertical slice).
- **Interface**: everything a caller must know to use the module correctly — type signature, invariants, ordering constraints, error modes, required configuration, and performance characteristics.
- **Implementation**: what sits inside a module's body. Use **adapter** when the seam role is the topic; **implementation** otherwise.
- **Depth**: leverage at the interface — the behaviour a caller or test exercises per unit of interface they have to learn. **Deep** hides substantial complexity behind a small surface; **shallow** exposes an interface nearly as complex as its body.
- **Seam** _(Michael Feathers)_: the location where a module's interface lives, allowing behaviour to change without editing callers.
- **Adapter**: a concrete thing that satisfies an interface at a seam (describes role, not size).
- **Leverage**: what callers gain from depth — one implementation pays back across N call sites and M tests.
- **Locality**: what maintainers gain from depth — change, bugs, knowledge, and verification concentrate in one place.

## Deep vs shallow

```
Deep module (target)               Shallow module (avoid)
┌─────────────────────┐            ┌───────────────────────────────┐
│   Small Interface   │            │        Large Interface        │
├─────────────────────┤            ├───────────────────────────────┤
│                     │            │  Thin pass-through body       │
│  Deep Implementation│            └───────────────────────────────┘
│                     │
└─────────────────────┘
```

When designing an interface, ask:
- Can I reduce the number of entry points?
- Can I simplify the parameters?
- Can I hide more complexity and invariants inside?

## Principles

- **Depth belongs to the interface, not the implementation.** A deep module can be internally composed of small, swappable parts behind **internal seams** without exposing them through its **external seam**.
- **The deletion test.** Imagine deleting the module. If complexity vanishes, it was a pass-through. If complexity reappears across N callers, it earns its keep.
- **The interface is the test surface.** Callers and tests cross the same seam. Needing to test *past* the interface signals the wrong module shape.
- **One adapter means a hypothetical seam; two adapters means a real one.** Introduce a seam only when something genuinely varies across it (typically production + test, or multiple backends).

## Designing for testability

1. **Accept dependencies, don't instantiate them internally.**
   ```typescript
   // Testable
   function processOrder(order: Order, paymentGateway: PaymentGateway) {}

   // Hard to test
   function processOrder(order: Order) {
     const gateway = new StripeGateway();
   }
   ```
2. **Return results instead of mutating shared state.**
   ```typescript
   // Testable
   function calculateDiscount(cart: Cart): Discount {}

   // Hard to test
   function applyDiscount(cart: Cart): void {
     cart.total -= discount;
   }
   ```
3. **Keep the surface small.** Fewer entry points and simpler parameters mean fewer, more durable tests.

## Rejected framings

- **Depth as lines-of-implementation / lines-of-interface** (rewards padding): use depth-as-leverage instead.
- **"Interface" as only a TypeScript `interface` or method signatures**: include invariants, ordering, and error modes.
- **"Boundary"**: overloaded with DDD bounded contexts; say **seam** or **interface**.

## Going deeper

- **Deepen a cluster of shallow modules** (`deepen`): read [`references/deepening.md`](references/deepening.md) for dependency categories, seam discipline, and replace-don't-layer testing.
- **Explore radically different interfaces in parallel** (`design-it-twice`): read [`references/design-it-twice.md`](references/design-it-twice.md).
