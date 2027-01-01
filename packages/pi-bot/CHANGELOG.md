# Changelog

## 2027-01-01 - v0.3.1

- Release what changed since each package's last version; see the entries below
- Keep why the bot let a report pass, for the page of the task.

## 2027-01-01 - v0.3.0

- Pi Bot rebuilt: one agent per task, phone protocol 3, models and context settings on the phone; AGY does read-only tasks
- **Breaking:** the phone protocol is 3. Update Heeler for Android together with this version; each side offers the update when the other is newer.
- Coming from 0.2.0 or earlier: persona files, projects and schedules stay. Tasks and the conversation start empty, and the old files are kept in `backup-0.2/`.
- Give every task one agent and its own page. What you say there reaches the agent directly, and its questions reach you directly, with the reason and what each choice leads to.
- Never take an extra wish for the answer to an open question, and never finish or merge a task whose agent has not read your last words.
- Stop only what your own words name. An unclear “stop” stops nothing and asks which one.
- Show where a sentence went, and move it to another task with one tap. Ask when it is unclear.
- Go on with a finished or stopped task in the same session, terminal and directory. After a merge it works on a new branch from the latest main.
- Keep words that the model failed on visible, and answer them on request, whatever was said since.
- Ask for a push on a card of its own after a merge, and hold everything `gh` does that is not known to only read, however its flags are written.
- Tell an agent in three lines how to work, and ask for its steps before it starts. Steps are told once; after that the agent only says how far it is, and finished steps keep their names.
- See on a task's page what the bot told its agent and what the agent answered: steps, questions and full reports, also those sent back.
- Keep the terminal of a finished task, the five used last. One that was closed opens again with its session.
- Ask agents for Mermaid diagrams, which the phone draws, instead of drawings made of characters. A report whose diagram cannot be drawn goes back with the line that is wrong.
- Look back with `/skill:bot-retro`: it counts what was returned, asked, moved or stuck, reads the worst cases and proposes changes to the prompts. The service keeps every version of them.
- Choose the model and how deep it thinks for the bot, for new tasks and for one task, on the phone. The conversation goes on with the new one.
- Show how full the conversation with the bot is as the model counts it, and with what. Start a new one on request, and sum a long one up after an hour of silence. All three numbers can be changed on the phone.
- Let AGY do read-only tasks, so they follow Pi's default model like all others. It can read, search and list files, and has no tool that writes or runs anything. This needs the pi-acp of the same release; with an older one the task stops and says so.
- Let RTK shorten the commands of read-only tasks too, when it is installed. It is asked before the sandbox is put around a command.
- Do not repeat the goal, the decisions and the whole last report to a session that still has them. It hears only what changed since, such as a merge.
- Go on in the same session when a follow-up comes before Pi has stored it.
- Let the summary limits be changed with a model whose window is small.
- Keep the tool lines of models with tools of their own, such as AGY, out of the chat.
- Put all tasks of a project into one Herdr workspace, one tab each, also when two start at once.
- Remember things for one project only, and take back what was just remembered.
- Tell the phone the steps of a task, its helpers, the time it was worked on and how full its session is. Sum up or renew a session, also the bot's.
- Remove steps by several partners, the conversations of large tasks and decisions of the bot on your behalf.

## 2026-12-31 - v0.2.0

- Pi Bot 0.2 on pi-durable with persona files, swipe-to-delete and openai-cache-12h, ACP startup model fix and supervisor mode, Goal live log widget and background-job check deferral
- **Breaking:** the bot runs inside the service on pi-durable and has no terminal any more. Talk to it in Heeler for Android; `/pending`, `/merge`, `/sendback` and `/decide` in its terminal are gone, and `pi-bot merge` stays. Update the app together with this version.
- Require Pi 1.11 and Node.js 22.19.
- Coming from 0.1.0: tasks, decisions, schedules and task directories stay, and rules move to `USER.md`. The conversation starts afresh; old session files stay on disk.
- A crash in the middle of an answer loses and repeats nothing. After a model error, tap once to try again.
- Do small things that belong to no project right away, in the bot's own directory or where you say, and open the resulting page, picture or text on the phone.
- Work with AGY models through Pi ACP 0.2.0: they report and ask, and their pushes and deletes wait for you.
- Take the user's three files `SOUL.md`, `USER.md` and `AGENTS.md` into account from the next sentence. The phone can change them.
- One table decides how a task moves between states, and the service gives the phone its names, colours, faces and notices.
- Tell partners only what is wanted. A review happens when you ask or the change is risky, a check is added when you ask, and the card says what nobody checked.
- Put worktrees in `<project>/.worktrees/<short-name>` on branch `bot/<short-name>`.
- See the agents in your other Herdr sessions, without touching them.
- Decide what is easy to change later, such as style or wording, without asking you, also when a partner asks. Only what is hard to undo reaches you.
- Start a partner's work only once it has the model it should use. A model error reads as what to do about it; the provider's own words are in the service log.
- Do not send a partner back to a command you refused.
- Extend `openai/gpt-6*` prompt cache TTL from `30m` to `12h` when `PI_CACHE_RETENTION=long`, matching `openai-cache-12h`.

## 2026-12-31 - v0.1.0

- add Pi Bot, one bot that dispatches work to visible Pi partners and asks only when you must decide
- Add the bot service: ledger, dispatch, ordered steps, questions, checks, review lookup, merge queue, schedules and recovery after a restart.
- Tell the phone what each working partner does right now, for example that tests run or which file changes.
- Add the bot and partner extensions, `/pi-bot`, `/pending`, `/merge`, `/sendback` and `/decide`.
- Run schedule scripts in a bubblewrap sandbox: projects are read-only and the merge interface is out of reach.
- Give read-only partners and the final reviewer a sandboxed shell and reading tools only.
- Merge one task at a time per repository, and check the request and the `main` checkout again right before the branch moves.
- Check and merge in a throwaway checkout of committed content, with an optional `--setup` command per project, and refuse partner commands that touch `main`.
- Work only in projects on your list. Add one by telling the bot, in the settings file or with `project add`; the bot can also start a new one.
- Let the first partner of a project find or add its check command and verify skill, and try the command in a clean directory before using it.
- Show work in repositories inside a project, and keep their directories after a merge. Linked worktrees in your `main` checkout no longer block a merge.
- Add the phone protocol on `bot.sock`, used by Heeler for Android.
