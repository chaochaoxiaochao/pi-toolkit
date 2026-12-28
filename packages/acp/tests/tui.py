"""Exercise real Pi TUI streaming and replay with an offline ACP child."""
import json
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic

import pexpect
import pyte

ROOT = Path(__file__).resolve().parents[1]
# Pi 1.10 can resolve the model before an extension provider's catalog and auth are published, at startup
# and again after /reload re-registers the provider (earendil-works/pi#8810). Retry a run once only for that
# failure; every other failure still fails.
STARTUP_RACE = re.compile(r'Model "[^"]+" not found|No models available|No API key found for the selected model')


class StartupRace(Exception):
    pass


def capture(directory, resume):
    env = dict(os.environ, TERM='xterm-256color', PI_CODING_AGENT_DIR=str(directory), PI_SKIP_VERSION_CHECK='1',
               ACP_LOG=str(directory / 'requests.log'))
    env.pop('PI_HERDR_SUBAGENTS_CHILD', None)
    args = ['-ne', '-ns', '--no-mcp', '-e', str(ROOT / 'extensions/acp.ts')]
    args += ['-c'] if resume else ['--model', 'agy/fixture', '--thinking', 'low']
    pi = pexpect.spawn(env.get('PI_TEST_BINARY', 'pi'), args, env=env, cwd=str(directory),
                       dimensions=(70, 94), encoding='utf-8', codec_errors='replace')
    screen = pyte.Screen(94, 70)
    terminal = pyte.Stream(screen)

    def until(marker, count=1):
        end = monotonic() + 15
        while monotonic() < end:
            try:
                terminal.feed(pi.read_nonblocking(65536, timeout=0.25))
            except pexpect.TIMEOUT:
                continue
            except pexpect.EOF:
                text = ' '.join('\n'.join(screen.display).split())
                if STARTUP_RACE.search(text):
                    raise StartupRace(text[-300:])
                raise
            text = '\n'.join(row.rstrip() for row in screen.display)
            if text.count(marker) >= count and 'Startup is still in progress' not in text:
                return text
        text = ' '.join('\n'.join(screen.display).split())
        if STARTUP_RACE.search(text):
            raise StartupRace(text[-300:])
        raise AssertionError((marker, [row.rstrip() for row in screen.display if row.strip()]))

    try:
        if not resume:
            until('[Extensions]')
        startup = '\n'.join(screen.display)
        if STARTUP_RACE.search(' '.join(startup.split())) and 'Inspecting' not in startup:
            raise StartupRace(' '.join(startup.split())[-300:])
        if not resume:
            while True:
                try:
                    terminal.feed(pi.read_nonblocking(65536, timeout=0.35))
                except pexpect.TIMEOUT:
                    break
            pi.send('Inspect the project and run the tests.\r')
        final = 'All three checks passed.'
        collapsed = until(final)
        assert collapsed.index('Inspecting') < collapsed.index('package.json') < collapsed.index('test script') < collapsed.index('npm test') < collapsed.index(final), collapsed
        assert 'node --test' not in collapsed
        pi.sendcontrol('o')
        expanded = until('Tool output: expanded')
        assert 'node --test' in expanded and 'tests 3' in expanded and 'fail 0' in expanded, expanded
        if resume:
            pi.send('/reload\r')
            restored = until('Reloaded keybindings')
            assert 'npm test' in restored and 'node --test' in restored, restored
            pi.send('/compact\r')
            compacted = until('AGY compacted its context')
            assert 'Compaction cancelled' not in compacted and 'npm test' in compacted, compacted
            pi.sendcontrol('o')
            assert 'node --test' not in until('Tool output: collapsed')
            pi.send('ask\r')
            until('1/2 · Drink?')
            requests = [json.loads(line) for line in (directory / 'requests.log').read_text().splitlines()]
            prompts = [r['params'] for r in requests if r['method'] == 'session/prompt'][-3:]
            assert len({p['sessionId'] for p in prompts}) == 1, prompts
            assert [p['prompt'] for p in prompts[1:]] == [[{'type': 'text', 'text': t}] for t in ['/compact', 'ask']]
            pi.send('\x1b[B\r')
            until('2/2 · Languages?')
            pi.send(' \x1b[B \x1b[D')
            until('✓ Coffee')
            pi.send('\x1b[C')
            until('✓ Python')
            pi.send('\x1b[B\r')
            until('Your answer')
            pi.send('Rust\r')
            answered = until('Recorded answers:')
            ask_tail = answered.rsplit('Run ask_question', 1)[1]
            assert 'Answer: Coffee' in ask_tail and 'TypeScript, Python, Rust' in ask_tail and 'Interrupted' not in ask_tail, answered
            pi.send('steer\r')
            until('Run slow step')
            pi.send('continue here\r')
            steered = until('Steered: continue here')
            assert 'Interrupted' not in steered and 'Moving on.' in steered, steered
            pi.send('truncate\r')
            truncated = until('Response was truncated before completion.')
            assert 'Interrupted' in truncated, truncated
            pi.send('hold\r')
            until('Searching fixture', 2)
            holding = until('ACP running: Searching fixture')
            assert 'ACP: 1 running' in holding, holding
            pi.sendcontrol('t')
            live = until('Thinking blocks:')
            assert 'Interrupted' not in live.rsplit('Searching fixture', 1)[1], live
            pi.send('\x1b')
            aborted = until('Interrupted', 2)
            assert 'ACP: 1 running' not in aborted, aborted
            pi.send('/fork\r')
            until('Select a user message')
            pi.send('\r')
            forked = until('Forked to new session')
            assert 'npm test' in forked and '[Run tests]' not in forked, forked
            pi.sendcontrol('u')
            pi.send('/resume\r')
            until('Resume Session (Current Folder)')
            until('› Inspect the project')
            pi.send('\r')
            until('Resumed session')
            pi.send('ask\r')
            until('1/2 · Drink?')
            assert 'Started a new AGY session with recent visible history only.' in '\n'.join(screen.display)
            pi.send('\x1b[B\x1b[B\r')
            until('Your answer')
            pi.send('Oolong\r')
            until('2/2 · Languages?')
            pi.send('\x1b[D')
            until('✓ Other… Oolong')
            pi.send('\x1b[C ')
            until('✓ TypeScript')
            pi.send('\x1b')
            until('Tea', 1)
            requests = [json.loads(line) for line in (directory / 'requests.log').read_text().splitlines()]
            prompts = [r['params']['prompt'][-1]['text'] for r in requests if r['method'] == 'session/prompt']
            assert prompts[-1] == 'ask' and not any('Oolong' in p for p in prompts), prompts
        return [s[s.index('Inspecting'):s.index(final) + len(final)] for s in [collapsed, expanded]]
    finally:
        pi.close(force=True)


with TemporaryDirectory(prefix='pi-acp-tui-') as tmp:
    root = Path(tmp)
    (root / 'acp.json').write_text(json.dumps({'agents': {'agy': {'command': str(ROOT / 'tests/fixture.mjs')}}}))
    def attempt(resume):
        try:
            return capture(root, resume)
        except StartupRace as race:
            print(f'retried after Pi startup race (earendil-works/pi#8810): {race}')
            return capture(root, resume)

    collapsed, expanded = attempt(False)
    replay, details = attempt(True)
    assert replay == collapsed and details == expanded
    if dest := os.getenv('ACP_CAPTURE_MEDIA'):
        Path(dest).write_text(json.dumps([collapsed.split('The test script')[0], collapsed, expanded]))
    print('PASS real TUI timeline, ask_question dialogs, Ctrl+O, replay, /reload, truncation, live Ctrl+T, Esc, /fork and /resume')
