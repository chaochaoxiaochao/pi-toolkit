---
check: bash .pi/goals/greet/check.sh
publish: forbidden
judge_model: openai/gpt-4.1
judge_thinking: high
judge: |
  The script uses its first argument as the name, not a hard-coded list of examples.
  The README shows both the default greeting and a named greeting.
max_failures: 3
---

## Objective
Write a Node.js command that greets a person by name.

## Done
Running `node greet.mjs` prints `Hello, world!`. With a name, print `Hello, <name>!` instead. Document both cases.

## Off limits
Only edit greet.mjs and README.md. Do not install dependencies or publish anything.

## Report
Report the files changed and the check result.
