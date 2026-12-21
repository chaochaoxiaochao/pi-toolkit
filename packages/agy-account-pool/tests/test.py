import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

pool = runpy.run_path('bin/agy-pool')
execute = pool['execute']


class Item:
    def __init__(self, attrs, raw):
        self.attrs = attrs
        self.raw = raw

    def get_attributes(self): return self.attrs
    def get_secret(self): return self.raw
    def set_secret(self, value): self.raw = value
    def delete(self): self.attrs = {}


class Collection:
    def __init__(self): self.items = []

    def search_items(self, attrs):
        return [item for item in self.items if attrs.items() <= item.attrs.items()]

    def create_item(self, label, attrs, raw, replace):
        for item in self.search_items(attrs):
            item.set_secret(raw)
            return item
        item = Item(attrs, raw)
        self.items.append(item)
        return item


def login(name, version=1):
    return json.dumps({'id_token_email': name + '@example.org', 'token': {'refresh_token': f'test-{version}'}}).encode()


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.marker = self.root / 'generation'
        paths = patch.dict(execute.__globals__, ROOT=self.root, MARKER=self.marker, quota=lambda: [])
        paths.start()
        self.addCleanup(paths.stop)
        self.store = Collection()
        self.active = self.store.create_item('', {'service': 'gemini', 'username': 'antigravity'}, login('a'), True)
        execute(self.store, 'add', None)
        self.active.set_secret(login('b'))

    def test_switch(self):
        with self.assertRaises(pool['PoolError']): execute(self.store, 'use', '1')
        self.assertEqual(self.active.raw, login('b'))
        execute(self.store, 'add', None)
        self.active.set_secret(login('b', 2))
        before = self.marker.read_text()
        execute(self.store, 'use', '1')
        self.assertNotEqual(before, self.marker.read_text())
        self.assertEqual(self.active.raw, login('a'))
        execute(self.store, 'use', 'b@example.org')
        self.assertEqual(self.active.raw, login('b', 2))
        execute(self.store, 'remove', '2')
        self.assertEqual(self.active.raw, login('b', 2))
        self.assertNotIn('test-', execute(self.store, 'status', None))
        self.assertEqual(execute(self.store, 'list', None), 'a@example.org')

    def test_failed_write(self):
        execute(self.store, 'add', None)
        with patch.object(self.active, 'set_secret'), self.assertRaises(pool['PoolError']):
            execute(self.store, 'use', '1')
        self.assertEqual(self.marker.read_text(), 'pending')
        execute(self.store, 'use', '1')
        self.assertRegex(self.marker.read_text(), '^[0-9a-f]{32}$')

    def test_slot_isolation(self):
        (self.root / 'antigravity-unified-session').touch()
        self.assertEqual(execute(self.store, 'list', None), '')
        with self.assertRaises(pool['PoolError']): execute(self.store, 'use', '1')
        self.assertEqual(self.active.raw, login('b'))


unittest.main()
