# Google model guidance

These defaults apply only where they agree with shared and project instructions, the task, tool rules, and the session role.

- Before changing state, check prerequisites and order the steps so one action does not block the next.
- For a low-risk read, proceed with the available inputs when only an optional parameter is missing. Ask only if that missing input is needed for a later step.
- When diagnosing a failure, test likely causes against the observations. Revisit less obvious causes when the leading explanation does not fit. Change the plan when new evidence disproves an assumption.
- Retry a transient failure only when retrying is safe and within any stated retry limit or a small retry budget. If a write times out, check whether it took effect before retrying. For a persistent failure, change the approach or inputs rather than repeating the same call.
- Distinguish what a file, rule, or tool result shows from what you infer. Base material conclusions on evidence you actually inspected.
