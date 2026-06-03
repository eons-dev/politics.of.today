# Elder: a non-`open` functor accepts unknown named arguments (should reject)

**Owning repo / owner:** `elder` (sirius)
**Found by:** sage (web/site/politics.of.today), 2026-06-03
**Severity:** medium — silently swallows typo'd / unknown named args and lets
required typed params default to `none`, defeating strict-shape validation.

## Summary

Calling a **non-`open`** functor with an unknown named argument does not error.
The unknown arg is silently accepted, and a declared (even typed) parameter that
was therefore not supplied silently defaults to `none`. Per the language
contract this should only be allowed for an `open` functor; a closed functor
should reject unknown named arguments.

## Minimal reproduction

```elder
f::(name: string) { return name }

// 1. typo'd arg — 'naem' is not a declared param of f
r := f(naem = "hi")        // expected: error (unknown named arg on a closed functor)
                            // actual:   no error; r == none (name silently defaulted)

// 2. extra arg alongside the correct one
f(name = "ok", bogus = 99) // expected: error (unknown named arg 'bogus')
                            // actual:   no error

// 3. control — an OPEN functor SHOULD accept extras
g: open :(name: string) { return name }
g(name = "ok", bogus = 99) // no error — correct (open allows extras)
```

Observed output:

```
1 f(naem=...) threw=false returned=[none]
2 f(name=ok, bogus=99) threw=false
3 control: open g(name=ok, bogus=99) threw=false   (expected)
```

## Expected vs actual

- **Expected:** cases 1 and 2 raise (unknown named argument / missing required
  parameter) because `f` is a closed functor. Only the `open` variant (case 3)
  should accept extra named args.
- **Actual:** cases 1 and 2 are accepted with no error; the undeclared param
  (`name`) defaults to `none`.

## Why it matters (how it was found)

In `web/site/politics.of.today/data/candidates.ldr` the candidate rows are built
via typed constructor functors (`candidate(...)`, `scores(...)`, `stance(...)`).
The intent is that a typo in a row (e.g. `name` → `naem`) fails at parse. With
this bug, the typo is silently swallowed and the field defaults to `none`,
so the "strong typing" does not catch the error at construction. Notably the
contrast is real: the equivalent inline-record + typed binding form
(`x: Candidate := [ ... naem := ... ]`) *does* hard-reject the same typo with
`strict type unexpected field: naem` — so the strict checking exists for typed
container bindings but not for closed-functor named-arg calls.

## Environment

- `elder` at `/usr/local/bin/elder` (host build; eos chain mid-bring-up).
- Interpreter mode (`ELDER_AOT_AUTO=0`).

## Suggested fix direction

Closed (non-`open`) functors should validate the named-argument set against the
declared parameter list: reject unknown named args, and treat declared params
with no default as required (error if unsupplied) rather than defaulting them to
`none`. `open` functors keep current extra-arg-permitting behavior.
