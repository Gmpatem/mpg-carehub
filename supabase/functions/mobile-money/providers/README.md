# Mobile money providers

Each real payment provider (MTN MoMo, Orange Money) will be added as one file in this folder implementing `MobileMoneyProvider` from `types.ts`:

- `start(request)` — sends the payment request to the provider.
- `state(reference)` — asks the provider for the current state (`waiting`, `paid`, `refused`, `no_answer`, `not_possible` with a reason, or `unknown`).

## Required rule

1. A webhook or message from a provider only starts a check; it is never trusted by itself.
2. The answer of `state()` decides whether a request is paid.
3. The amount returned by `state()` must equal the amount asked before the request is marked `paid`.
4. `unknown` never becomes `failed`: the request stays `waiting` and is checked again later.
