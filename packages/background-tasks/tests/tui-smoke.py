#!/usr/bin/env python3
"""Exercise a real Pi TUI through a PTY and an offline fixture provider.

BG_SMOKE_RENDER=1 relays the actual ANSI stream into an isolated terminal window.
BG_SMOKE_CAPTURE=1 captures only that named window (requires X11 + ImageMagick).
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import termios
import tty

import pexpect

PKG = Path(__file__).resolve().parents[1]
ROOT = PKG.parents[1]
OUT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / '.cache/verification/background-tui'
OUT.mkdir(parents=True, exist_ok=True)
work = Path(tempfile.mkdtemp(prefix='pi-bg-tui-'))
events_path = work / 'events.jsonl'
render = os.environ.get('BG_SMOKE_RENDER') == '1'
capture = os.environ.get('BG_SMOKE_CAPTURE') == '1'
env = dict(os.environ, PI_CODING_AGENT_DIR=str(work), PI_OFFLINE='1', BG_SMOKE_EVENTS=str(events_path), TERM='xterm-256color', COLORTERM='truecolor')
env.pop('PI_HERDR_SUBAGENTS_CHILD', None)
# Task UI is local and independent of terminal host.
(work / 'settings.json').write_text(json.dumps({'quietStartup': True}))
args = ['--no-extensions', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--no-session', '--offline',
        '-e', 'builtin:codemode', '-e', str(PKG / 'extensions/background-tasks.ts'),
        '-e', str(ROOT / 'packages/scheduler/extensions/scheduler.ts'), '-e', str(PKG / 'tests/fixtures/provider.ts'),
        '--tools', 'bash,codemode,background_task,schedule', '--model', 'bg-fixture/deterministic', '--tui-mode', os.environ.get('BG_SMOKE_TUI_MODE', 'fullscreen')]
size = os.get_terminal_size(sys.stdout.fileno()) if render else os.terminal_size((140, 42))
terminal_settings = termios.tcgetattr(sys.stdin.fileno()) if render else None
if render:
    tty.setraw(sys.stdin.fileno())
child = pexpect.spawn(os.environ.get('PI_TEST_BINARY', shutil.which('pi')), args, cwd=str(work), env=env,
                      encoding='utf-8', codec_errors='replace', dimensions=(size.lines, size.columns), timeout=20)
child.linesep = '\r'
raw = ''
raw_file = (OUT / 'terminal.ansi').open('w')
screens = []


def pump(seconds=0.1):
    global raw
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            data = child.read_nonblocking(65536, timeout=min(0.05, max(0.001, deadline - time.monotonic())))
            raw += data
            raw_file.write(data)
            raw_file.flush()
            if render:
                sys.stdout.write(data)
                sys.stdout.flush()
        except pexpect.TIMEOUT:
            pass
        except pexpect.EOF:
            break


def events():
    if not events_path.exists():
        return []
    return [json.loads(line) for line in events_path.read_text().splitlines() if line]


def wait(check, label, timeout=20):
    deadline = time.monotonic() + timeout
    while not check():
        pump()
        if not child.isalive():
            raise AssertionError('Pi exited before ' + label)
        if time.monotonic() > deadline:
            raise AssertionError('Timeout waiting for ' + label + '\n' + raw[-4000:])
    pump(0.15)


def send(text):
    child.sendline(text)
    pump(0.1)


def tools(name='background_task'):
    return [e for e in events() if e.get('event') == 'tool_end' and e.get('name') == name]


def finished(status):
    return [t for e in events() if e.get('event') == 'custom' and e.get('type') == 'background-task-finished'
            for t in e.get('details', {}).get('tasks', []) if t.get('status') == status]


def shot(name):
    pump(0.2)
    if capture:
        info = subprocess.check_output(['xwininfo', '-name', 'π - ' + work.name], text=True)
        window = next(line.split()[3] for line in info.splitlines() if 'Window id:' in line)
        path = OUT / (name + '.png')
        subprocess.run(['import', '-window', window, str(path)], check=True)
        screens.append(str(path))


def alive(pid):
    try:
        os.kill(pid, 0)
        stat = Path(f'/proc/{pid}/stat')
        return not (stat.exists() and stat.read_text().split(') ', 1)[1].startswith('Z '))
    except ProcessLookupError:
        return False


def start_long():
    before = len(tools('bash'))
    send('SMOKE_LONG')
    wait(lambda: len(tools('bash')) > before and (work / 'child.pid').exists(), 'lifecycle task')
    return [int((work / file).read_text()) for file in ['shell.pid', 'child.pid']]


try:
    wait(lambda: any(e.get('event') == 'loaded' for e in events()), 'extension startup')
    loaded = next(e for e in events() if e.get('event') == 'loaded')
    assert loaded['tools'].count('background_task') == 1
    send('/schedule add 1h Check release status')
    wait(lambda: 'active schedule' in raw, 'Scheduler widget')
    send('SMOKE_EXPOSURE')
    wait(lambda: bool(tools('codemode')), 'Codemode exposure check')
    assert 'BACKGROUND_CALL_BLOCKED' in str(tools('codemode')[-1]['result'])
    assert 'BASH_BG_BLOCKED' in str(tools('codemode')[-1]['result'])
    assert not (work / 'should-not-exist').exists()
    wait(lambda: any(e.get('event') == 'settled' for e in events()), 'exposure turn completion')
    settled_count = len([e for e in events() if e.get('event') == 'settled'])
    before_start = len(tools('bash'))
    send('SMOKE_START')
    wait(lambda: len(tools('bash')) >= before_start + 5, 'model startup batch')
    starts = tools('bash')[before_start:before_start + 5]
    assert all(not s['isError'] for s in starts[:4]) and starts[4]['isError'], starts
    first = starts[0]['result']['structuredContent']['task']
    second = starts[1]['result']['structuredContent']['task']
    assert first['status'] == second['status'] == 'running'
    wait(lambda: len([e for e in events() if e.get('event') == 'settled']) > settled_count, 'foreground turn completion')
    assert not finished('succeeded'), 'Sleeping job must survive foreground turn completion'
    shot('running')
    child.send('\x1bj')
    wait(lambda: 'active shells' in raw, 'shell list')
    child.send('\r')
    wait(lambda: 'Shell details' in raw, 'shell details')
    shot('details')
    child.send('\x1b')
    pump(0.2)
    send('SMOKE_CANCEL')
    wait(lambda: len(finished('cancelled')) == 3, 'cancel notifications')
    wait(lambda: bool(finished('succeeded')), 'successful background notification')
    shot('completed')
    send('SMOKE_OUTPUT')
    wait(lambda: any(e.get('result', {}).get('structuredContent', {}).get('output') == 'BUILD SUCCESSFUL\n' for e in tools()), 'explicit output query')
    wait(lambda: 'BACKGROUND_NOTIFICATION_RECEIVED' in raw, 'main agent automatic response')
    pump(0.5)
    notified_ids = [t['id'] for e in events() if e.get('event') == 'custom' and e.get('type') == 'background-task-finished'
                    for t in e.get('details', {}).get('tasks', [])]
    assert len(notified_ids) == 4 and len(set(notified_ids)) == 4, f'Duplicate or missing notifications: {notified_ids}'
    pump(5.3)
    shot('history')

    before_promote = len(tools('bash'))
    send('SMOKE_PROMOTE')
    wait(lambda: (work / 'promote.pid').exists(), 'foreground bash started for Alt+G')
    promote_pid = int((work / 'promote.pid').read_text().strip())
    child.send('\x1bg')
    wait(lambda: len(tools('bash')) > before_promote, 'Alt+G foreground-to-background promotion')
    promoted = tools('bash')[-1]['result']['structuredContent']
    assert promoted.get('backgrounded_reason') == 'manual', promoted
    assert alive(promote_pid), 'Alt+G must not kill the promoted foreground shell'
    (work / 'promote.release').write_text('go')
    wait(lambda: any(t['id'] == promoted['background_task_id'] for t in finished('succeeded')), 'promoted task completion')
    assert Path(promoted['task']['log_path']).read_text() == 'PROMOTE_BEFORE\nPROMOTE_AFTER\n'

    pids = start_long()
    loaded_count = len([e for e in events() if e.get('event') == 'loaded'])
    send('/reload')
    wait(lambda: len([e for e in events() if e.get('event') == 'loaded']) > loaded_count, 'reload')
    wait(lambda: all(not alive(pid) for pid in pids), 'reload process cleanup')
    (work / 'child.pid').unlink(missing_ok=True)
    pids = start_long()
    send('/new')
    wait(lambda: all(not alive(pid) for pid in pids), 'new-session process cleanup')
    (work / 'child.pid').unlink(missing_ok=True)
    pids = start_long()
    child.sendcontrol('d')
    pump(0.15)
    if child.isalive():
        child.sendcontrol('d')
    deadline = time.monotonic() + 10
    while child.isalive() and time.monotonic() < deadline:
        pump()
    assert not child.isalive(), 'Pi did not exit cleanly'
    assert all(not alive(pid) for pid in pids), 'Quit leaked a shell or child process'
    records = events()
    logs = [e['result']['structuredContent']['task']['log_path'] for e in tools('bash')
            if e.get('result', {}).get('structuredContent', {}).get('task')]
    assert all(not Path(path).exists() for path in logs), 'Session logs were not removed'
    (OUT / 'events.jsonl').write_text('\n'.join(json.dumps(e) for e in records) + '\n')
    (OUT / 'result.json').write_text(json.dumps({'passed': True, 'screenshots': screens,
        'checks': ['four jobs', 'fifth rejected', 'Codemode background calls blocked', 'model returns while jobs live', 'Scheduler coexistence', 'Alt+J list/details',
                   'cancel notifications', 'success notification', 'main agent notification', 'no duplicate persisted notifications',
                   '5-second terminal row', 'Alt+G PTY foreground promotion', 'reload cleanup', 'new-session cleanup', 'quit cleanup']}, indent=2))
except Exception:
    (OUT / 'error.txt').write_text(traceback.format_exc())
    raise
finally:
    if child.isalive():
        child.sendcontrol('d')
        pump(0.1)
        if child.isalive():
            child.sendcontrol('d')
            pump(0.5)
        if child.isalive():
            child.terminate(force=True)
    raw_file.close()
    if terminal_settings is not None:
        termios.tcsetattr(sys.stdin.fileno(), termios.TCSADRAIN, terminal_settings)
    if events_path.exists() and not (OUT / 'events.jsonl').exists():
        shutil.copyfile(events_path, OUT / 'events.jsonl')
    shutil.rmtree(work)
