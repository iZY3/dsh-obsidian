import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { apply } from '../index.js';

async function fixture(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'obsidian-test-'));
  t.after(async () => {
    const resolved = path.resolve(root);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    assert.ok(path.basename(resolved).startsWith('obsidian-test-'));
    await fsp.rm(resolved, { recursive: true, force: true });
  });
  let rpc;
  let prompt;
  const tools = new Map();
  const connection = { rpc: { handle(_channel, handler) { rpc = handler; return () => {}; } } };
  apply({
    inject(deps, callback) {
      if (deps.includes('webServer')) callback({ get: (name) => name === 'connection' ? connection : undefined, effect: (fn) => fn() });
      if (deps.includes('tools')) callback({ tools: { register(tool) { tools.set(tool.name, tool); return () => {}; } }, effect: (fn) => fn() });
      if (deps.includes('systemPrompt')) callback({ systemPrompt: { context(value) { prompt = value; return () => {}; } }, effect: (fn) => fn() });
    },
  });
  const call = (op, args = {}) => rpc(op, { vaultPath: root, ...args });
  const ok = async (op, args) => { const result = await call(op, args); assert.equal(result.ok, true, result.error?.message); return result.value; };
  return { root, call, ok, prompt, tools };
}

test('prompt context is session-specific, literal, and cleared independently', async (t) => {
  const { root, call, ok, prompt } = await fixture(t);
  await ok('context.sync', { sessionId: 'A', notePath: 'template.md', noteContent: '# {{title}}\n{{date}}' });
  await ok('context.sync', { sessionId: 'B', notePath: 'other.md', noteContent: 'Private B' });
  const forSession = (id) => prompt.text({ agent: { session: { id } } });
  assert.equal(prompt.interpolate, false);
  assert.match(forSession('A'), /\{\{title\}\}/);
  assert.doesNotMatch(forSession('A'), /Private B/);
  assert.match(forSession('B'), /Private B/);
  assert.equal(forSession('unrelated'), '');
  assert.equal(prompt.text(), '');
  assert.equal(prompt.text({ sessionId: 'A' }), '');
  await ok('context.sync', { sessionId: 'A', vaultPath: null });
  assert.equal(forSession('A'), '');
  assert.match(forSession('B'), /Private B/);
  assert.equal((await call('context.sync', { vaultPath: null })).ok, false);
  assert.equal((await call('context.sync', { noteContent: 'unscoped' })).ok, false);
  assert.equal((await call('context.sync', { sessionId: '  ', vaultPath: root })).ok, false);
});

test('tool writes update only matching sessions and their frontmatter', async (t) => {
  const { root, ok, prompt, tools } = await fixture(t);
  await ok('context.sync', { sessionId: 'A', notePath: 'note.md', noteContent: 'old A' });
  await ok('context.sync', { sessionId: 'B', notePath: 'other.md', noteContent: 'B' });
  await tools.get('obsidian_notes').execute({ action: 'write', vaultPath: root, notePath: 'note.md', content: '---\ntitle: New\n---\nUpdated A' });
  assert.match(prompt.text({ agent: { session: { id: 'A' } } }), /Updated A/);
  assert.match(prompt.text({ agent: { session: { id: 'A' } } }), /"title":"New"/);
  assert.doesNotMatch(prompt.text({ agent: { session: { id: 'B' } } }), /Updated A/);
});

test('all write modes enforce UTF-8 byte limits before modifying disk', async (t) => {
  const { root, call, ok } = await fixture(t);
  const limit = 2 * 1024 * 1024;
  const boundary = '你'.repeat(Math.floor(limit / 3)) + 'xx';
  assert.equal(Buffer.byteLength(boundary), limit);
  await ok('notes.write', { notePath: 'boundary.md', content: boundary, mode: 'create' });
  assert.equal((await ok('notes.read', { notePath: 'boundary.md' })).size, limit);
  for (const mode of ['overwrite', 'append']) {
    const result = await call('notes.write', { notePath: 'boundary.md', content: mode === 'append' ? 'x' : boundary + 'x', mode });
    assert.equal(result.ok, false);
    assert.match(result.error.message, /maximum writable size/);
    assert.equal(await fsp.readFile(path.join(root, 'boundary.md'), 'utf8'), boundary);
  }
  const result = await call('notes.write', { notePath: 'new/fail.md', content: boundary + 'x', mode: 'create' });
  assert.equal(result.ok, false);
  assert.equal(fs.existsSync(path.join(root, 'new')), false);
  await ok('notes.write', { notePath: 'small.md', content: '你', mode: 'create' });
  assert.equal((await ok('notes.write', { notePath: 'small.md', content: '好', mode: 'append' })).content, '你\n\n好');
});

test('create never overwrites an existing note, including concurrent creation', async (t) => {
  const { root, call } = await fixture(t);
  const results = await Promise.all(['first', 'second'].map((content) => call('notes.write', { notePath: 'same.md', content, mode: 'create' })));
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.match(results.find((r) => !r.ok).error.message, /already exists/);
  const winner = results.find((r) => r.ok).value.content;
  assert.equal(await fsp.readFile(path.join(root, 'same.md'), 'utf8'), winner);
});

test('append propagates read errors without attempting a write', async (t) => {
  const { root, call } = await fixture(t);
  await fsp.writeFile(path.join(root, 'note.md'), 'keep');
  const read = fsp.readFile.bind(fsp);
  t.mock.method(fsp, 'readFile', async (file, ...args) => {
    if (file === path.join(root, 'note.md')) throw Object.assign(new Error('unreadable'), { code: 'EACCES' });
    return read(file, ...args);
  });
  assert.equal((await call('notes.write', { notePath: 'note.md', content: 'append', mode: 'append' })).ok, false);
  assert.equal(await read(path.join(root, 'note.md'), 'utf8'), 'keep');
});

test('repeated deletion preserves each version and returns its actual trash path', async (t) => {
  const { root, ok } = await fixture(t);
  const destinations = [];
  for (const content of ['first', 'second', 'third']) {
    await ok('notes.write', { notePath: 'folder/repeat.md', content });
    const deleted = await ok('notes.delete', { notePath: 'folder/repeat.md' });
    assert.equal(deleted.deleted, true);
    assert.equal(fs.existsSync(path.join(root, 'folder/repeat.md')), false);
    destinations.push(deleted.trashedTo);
    assert.equal(await fsp.readFile(path.join(root, deleted.trashedTo), 'utf8'), content);
  }
  assert.equal(new Set(destinations).size, 3);
  assert.equal(await fsp.readFile(path.join(root, destinations[0]), 'utf8'), 'first');
});

test('trash handles a concurrently claimed name without overwriting it', async (t) => {
  const { root, ok } = await fixture(t);
  await ok('notes.write', { notePath: 'note.md', content: 'current' });
  const copy = fsp.copyFile.bind(fsp);
  let first = true;
  t.mock.method(fsp, 'copyFile', async (source, target, flags) => {
    assert.equal(flags, fs.constants.COPYFILE_EXCL);
    if (first) { first = false; await fsp.writeFile(target, 'concurrent previous version'); }
    return copy(source, target, flags);
  });
  const deleted = await ok('notes.delete', { notePath: 'note.md' });
  assert.notEqual(deleted.trashedTo, '.trash/note.md');
  assert.equal(await fsp.readFile(path.join(root, '.trash/note.md'), 'utf8'), 'concurrent previous version');
  assert.equal(await fsp.readFile(path.join(root, deleted.trashedTo), 'utf8'), 'current');
});

test('failed trash copy leaves the source and older trash intact', async (t) => {
  const { root, call, ok } = await fixture(t);
  await ok('notes.write', { notePath: 'note.md', content: 'keep source' });
  await fsp.mkdir(path.join(root, '.trash'));
  await fsp.writeFile(path.join(root, '.trash/note.md'), 'keep trash');
  t.mock.method(fsp, 'copyFile', async () => { throw Object.assign(new Error('cannot copy'), { code: 'EACCES' }); });
  assert.equal((await call('notes.delete', { notePath: 'note.md' })).ok, false);
  assert.equal(await fsp.readFile(path.join(root, 'note.md'), 'utf8'), 'keep source');
  assert.equal(await fsp.readFile(path.join(root, '.trash/note.md'), 'utf8'), 'keep trash');
});

test('Windows rejects case variants of protected directories for every file operation', { skip: process.platform !== 'win32' }, async (t) => {
  const { root, call } = await fixture(t);
  for (const dir of ['.obsidian', '.git']) {
    await fsp.mkdir(path.join(root, dir));
    await fsp.writeFile(path.join(root, dir, 'protected.md'), 'unchanged');
    for (const endpoint of ['notes.read', 'notes.write', 'notes.delete']) {
      const result = await call(endpoint, { notePath: `${dir.toUpperCase()}/protected.md`, content: 'bad' });
      assert.equal(result.ok, false);
      assert.match(result.error.message, /protected directory/);
    }
    assert.equal(await fsp.readFile(path.join(root, dir, 'protected.md'), 'utf8'), 'unchanged');
  }
});
