import json
import os
from pathlib import Path
import subprocess
import secretstorage

if __name__ == '__main__':
    home = Path.home()
    if home != Path(os.environ['XDG_RUNTIME_DIR']) or not str(home).startswith('/tmp/tmp.'):
        raise SystemExit('Run via tests/isolated.sh only')
    agy = home / 'agy'
    data = {'groups': [{'name': 'Gemini', 'buckets': [{'name': 'Weekly', 'remaining_fraction': 0.86}]}]}
    agy.write_text("#!/bin/sh\necho '" + json.dumps({'command': {'data': data}}) + "'\n")
    agy.chmod(0o700)
    bus = secretstorage.dbus_init()
    collection = secretstorage.Collection(bus, '/org/freedesktop/secrets/collection/login')
    for name in ('bob', 'alice'):
        raw = json.dumps({'id_token_email': name + '@example.com', 'token': {'refresh_token': 'fixture-' + name}})
        collection.create_item('Test', {'service': 'gemini', 'username': 'antigravity'}, raw.encode(), replace=True)
        subprocess.run([os.environ['POOL_CLI'], 'add'], check=True)
