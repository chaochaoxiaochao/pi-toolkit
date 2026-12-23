---
name: setup-repo
description: Set up a repository so Pi can run a long task unattended and return a change you can trust. Pass `verify` to only write the repository's verify skill.
disable-model-invocation: true
---

# setup-repo

Adapted for Pi from the prompts in Anthropic's [Rethinking Claude Code best practices](https://claude.dev/blog/rethinking-claude-code-best-practices).

Read only the file for the request:

- With `verify`: [references/verify.md](references/verify.md) writes the repository's verify skill.
- Without arguments: [references/full-setup.md](references/full-setup.md) does the whole setup.
