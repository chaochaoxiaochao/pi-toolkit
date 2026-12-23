# Write the verify skill

Write `.agents/skills/verify/SKILL.md`. It explains how to check a change by really running this project, the way someone would use it. If the file exists, follow it first and fix what fails instead of rewriting it.

- **Description**: say what it proves and end with "Use before claiming a change is done." Pi has no built-in commit reminder, so the description, plus one line in the project's `AGENTS.md`, is what makes the model load it.
- **Commands**: the exact ones to install the project, start it, and get test data in.
- **Environment**: it works from a fresh clone, without a screen, and with test data only.
- **For every change**: go through the part that changed, try something that should fail, and show the output or a screenshot. For a web page use the `web-browser` skill; for an Android app use `android-ui`.
- **Boundaries**: name the commands that publish, push, or deploy, so a verification run never calls them.

Then follow it yourself in a fresh clone in a temporary folder and fix the steps that do not work. A clone only contains commits, so commit first when the user has allowed commits; otherwise copy the uncommitted files into the clone and say so. Done means every step ran there, with its output shown. Report anything slow or flaky in the project.

Pi loads project skills only in a trusted project. In print mode pass `--approve`, or the skill is silently skipped.
