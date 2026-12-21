import assert from 'node:assert/strict';
import { agyPoolArgumentCompletions } from '../extensions/agy-account-pool.ts';

const accounts = async () => ['alice@example.com', 'bob@example.com'];

assert.deepEqual(
  (await agyPoolArgumentCompletions('', accounts)).map(item => item.value),
  ['status', 'add', 'use', 'remove'],
);
assert.deepEqual(
  (await agyPoolArgumentCompletions('u', accounts)).map(item => item.value),
  ['use'],
);
assert.deepEqual(await agyPoolArgumentCompletions('use', accounts), []);
assert.deepEqual(await agyPoolArgumentCompletions('status', accounts), []);
assert.deepEqual(await agyPoolArgumentCompletions('status ', accounts), []);
assert.deepEqual(await agyPoolArgumentCompletions('add ', accounts), []);
assert.deepEqual(await agyPoolArgumentCompletions('use ', accounts), [
  { value: 'use alice@example.com', label: '1. alice@example.com' },
  { value: 'use bob@example.com', label: '2. bob@example.com' },
]);
assert.deepEqual(await agyPoolArgumentCompletions('use b', accounts), [
  { value: 'use bob@example.com', label: '2. bob@example.com' },
]);
assert.deepEqual(await agyPoolArgumentCompletions('use 1', accounts), [
  { value: 'use alice@example.com', label: '1. alice@example.com' },
]);
assert.deepEqual(await agyPoolArgumentCompletions('use bob@example.com', accounts), []);
assert.deepEqual(await agyPoolArgumentCompletions('use bob@example.com extra', accounts), []);
assert.deepEqual(await agyPoolArgumentCompletions('remove ', accounts), [
  { value: 'remove alice@example.com', label: '1. alice@example.com' },
  { value: 'remove bob@example.com', label: '2. bob@example.com' },
]);

console.log('AGY pool argument completion tests passed');
