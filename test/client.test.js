import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientHarness, deferred, openStudio } from './client-harness.js';

async function setup(t, options) {
  const h = await clientHarness(options);
  t.after(() => h.unmount());
  return h;
}
const callsFor = (h, op) => h.calls.filter((call) => call.op === op);
const breadcrumb = (h) => h.find((n) => n.props.className === 'dshObsNoteBreadcrumb')?.children[0];
const noteTree = (h) => h.find((n) => n.type?.name === 'NoteTreeNodes')?.props.nodes;

test('a late read from A cannot replace a B note or change the save destination', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op === 'notes.read' && p.vaultPath.endsWith('/A') && p.notePath === 'other.md') await held.promise;
    return next(op, p);
  } });
  await openStudio(h);
  const reading = h.openNote('other.md');
  await h.flush();
  h.openVault(1);
  await h.flush();
  held.resolve();
  await reading;
  await h.flush();
  assert.equal(breadcrumb(h), 'b.md');
  assert.equal(h.editor().props.value, 'Saved B');
  h.edit('Updated B'); await h.flush();
  await h.button('studio.save').props.onClick(); await h.flush();
  assert.deepEqual(callsFor(h, 'notes.write').at(-1).payload, { vaultPath: h.vaults[1].path, notePath: 'b.md', content: 'Updated B', mode: 'overwrite' });
});

test('the latest note request wins when reads finish in reverse order', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op === 'notes.read' && p.notePath === 'other.md') await held.promise;
    return next(op, p);
  } });
  await openStudio(h);
  const first = h.openNote('other.md'); await h.flush();
  await h.openNote('a.md'); await h.flush();
  held.resolve(); await first; await h.flush();
  assert.equal(breadcrumb(h), 'a.md');
});

test('typing while another note loads preserves the current draft', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op === 'notes.read' && p.notePath === 'other.md') await held.promise;
    return next(op, p);
  } });
  await openStudio(h);
  const reading = h.openNote('other.md'); await h.flush();
  h.edit('Typed during read'); await h.flush();
  held.resolve(); await reading; await h.flush();
  assert.equal(breadcrumb(h), 'a.md');
  assert.equal(h.editor().props.value, 'Typed during read');
});

test('an old vault listing cannot replace the current tree or auto-select a note', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op === 'notes.list' && p.vaultPath.endsWith('/A')) await held.promise;
    return next(op, p);
  } });
  const openingA = h.openVault(0); await h.flush();
  h.openVault(1); await h.flush();
  held.resolve(); await openingA; await h.flush();
  assert.equal(breadcrumb(h), 'b.md');
  assert.deepEqual(Array.from(noteTree(h), (n) => n.path), ['b.md']);
});

test('late session connection cannot bind the old vault, and AI waits for the current one', async (t) => {
  const a = deferred(); const b = deferred();
  const h = await setup(t, { ensureVaultSession: (root) => root.endsWith('/A') ? a.promise : b.promise });
  const openingA = h.openVault(0); await h.flush();
  assert.equal(h.button('studio.aiSummarize').props.disabled, true);
  h.openVault(1); await h.flush();
  a.resolve('session-A'); await openingA; await h.flush();
  assert.equal(h.retained.includes('session-A'), false);
  assert.equal(h.button('studio.aiSummarize').props.disabled, true);
  b.resolve('session-B'); await h.flush();
  assert.equal(h.button('studio.aiSummarize').props.disabled, false);
  assert.deepEqual(h.retained, ['session-B']);
});

test('unsaved navigation can be cancelled without reading or writing the target', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.edit('Unsaved'); await h.flush();
  const count = callsFor(h, 'notes.read').length;
  const navigation = h.openNote('other.md'); await h.flush();
  assert.ok(h.modal());
  assert.equal(callsFor(h, 'notes.read').length, count);
  await h.choose('cancel'); await navigation; await h.flush();
  assert.equal(breadcrumb(h), 'a.md');
  assert.equal(h.editor().props.value, 'Unsaved');
  assert.equal(callsFor(h, 'notes.write').length, 0);
});

test('discard continues to the target without saving the discarded draft', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.edit('Discard me'); await h.flush();
  const navigation = h.openNote('other.md'); await h.flush();
  await h.choose('discard'); await navigation; await h.flush();
  assert.equal(breadcrumb(h), 'other.md');
  assert.equal(h.editor().props.value, 'Other A');
  assert.equal(callsFor(h, 'notes.write').length, 0);
  assert.equal(h.notes.get(h.vaults[0].path)[0].content, 'Saved A');
});

test('save and continue saves the original note before navigation', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.edit('Save me'); await h.flush();
  const navigation = h.openNote('other.md'); await h.flush();
  await h.choose('save'); await navigation; await h.flush();
  assert.equal(breadcrumb(h), 'other.md');
  assert.equal(h.notes.get(h.vaults[0].path)[0].content, 'Save me');
  assert.equal(h.modal(), undefined);
});

test('a failed save leaves the confirmation open, preserves the draft, and cancels navigation', async (t) => {
  const h = await setup(t, { rpc: (op, p, next) => {
    if (op === 'notes.write') throw new Error('disk full');
    return next(op, p);
  } });
  await openStudio(h);
  h.edit('Keep me'); await h.flush();
  const navigation = h.openNote('other.md'); await h.flush();
  await h.choose('save'); await h.flush();
  assert.equal(breadcrumb(h), 'a.md');
  assert.equal(h.editor().props.value, 'Keep me');
  assert.match(h.modal().props.error, /disk full/);
  await h.choose('cancel'); await navigation; await h.flush();
});

test('vault switching and returning to the browser both protect unsaved changes', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.edit('Draft A'); await h.flush();
  h.openVault(1); await h.flush();
  assert.ok(h.modal());
  await h.choose('cancel'); await h.flush();
  assert.equal(breadcrumb(h), 'a.md');
  h.find((n) => n.type === 'button' && n.children.some((c) => typeof c === 'string' && c.includes('studio.backToVaults'))).props.onClick();
  await h.flush(); assert.ok(h.modal());
  await h.choose('discard'); await h.flush();
  assert.equal(h.tree().props['data-testid'], 'obsidian-vault-browser');
});

test('new notes and missing WikiLinks use the same confirmation and exclusive creation', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.edit('Keep original'); await h.flush();
  h.find((n) => n.props.title === 'studio.newNote').props.onClick(); await h.flush();
  h.find((n) => n.type === 'input' && n.props.placeholder === 'studio.newNotePrompt').props.onChange({ target: { value: 'new.md' } });
  await h.flush();
  const input = h.find((n) => n.type === 'input' && n.props.placeholder === 'studio.newNotePrompt');
  input.props.onKeyDown({ key: 'Enter' }); await h.flush();
  assert.ok(h.modal());
  await h.choose('cancel'); await h.flush();
  assert.equal(callsFor(h, 'notes.write').length, 0);
  const preview = h.find((n) => n.type?.name === 'MarkdownPreview');
  // Reading view exposes the WikiLink handler used by the actual preview.
  if (!preview) { h.button('studio.mode.split').props.onClick(); await h.flush(); }
  const navigation = h.find((n) => n.type?.name === 'MarkdownPreview').props.onOpenWikiLink('Missing');
  await h.flush(); assert.ok(h.modal());
  await h.choose('discard'); await navigation; await h.flush();
  assert.equal(callsFor(h, 'notes.write').at(-1).payload.mode, 'create');
  assert.equal(breadcrumb(h), 'Missing.md');
});

test('save preserves text typed while the write request is in flight', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op === 'notes.write') await held.promise;
    return next(op, p);
  } });
  await openStudio(h);
  h.edit('Snapshot'); await h.flush();
  const saving = h.button('studio.save').props.onClick(); await h.flush();
  h.edit('Newer typing'); await h.flush();
  held.resolve(); await saving; await h.flush();
  assert.equal(h.notes.get(h.vaults[0].path)[0].content, 'Snapshot');
  assert.equal(h.editor().props.value, 'Newer typing');
  assert.ok(h.button('studio.save'));
});

test('a rapid second save joins the current write instead of racing it', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => { if (op === 'notes.write') await held.promise; return next(op, p); } });
  await openStudio(h); h.edit('one save'); await h.flush();
  const handler = h.button('studio.save').props.onClick;
  const first = handler(); const second = handler(); await h.flush();
  assert.equal(callsFor(h, 'notes.write').length, 1);
  held.resolve(); await Promise.all([first, second]); await h.flush();
});

test('beforeunload warns only while the current note is dirty', async (t) => {
  const h = await setup(t); await openStudio(h);
  let warned = 0;
  h.dispatch('beforeunload', { preventDefault() { warned++; } });
  assert.equal(warned, 0);
  h.edit('Unsaved'); await h.flush();
  const event = { preventDefault() { warned++; } };
  h.dispatch('beforeunload', event);
  assert.equal(warned, 1); assert.equal(event.returnValue, '');
  await h.button('studio.save').props.onClick(); await h.flush();
  h.dispatch('beforeunload', { preventDefault() { warned++; } });
  assert.equal(warned, 1);
});

test('delete button issues one deletion, refreshes on success, and preserves state on failure', async (t) => {
  let failing = true;
  const h = await setup(t, { rpc: (op, p, next) => {
    if (op === 'notes.delete' && failing) throw new Error('delete failed');
    return next(op, p);
  } });
  await openStudio(h);
  await h.find((n) => n.props.title === 'studio.deleteNote').props.onClick(); await h.flush();
  assert.equal(breadcrumb(h), 'a.md'); assert.equal(h.editor().props.value, 'Saved A');
  failing = false;
  const handler = h.find((n) => n.props.title === 'studio.deleteNote').props.onClick;
  await Promise.all([handler(), handler()]); await h.flush();
  assert.equal(callsFor(h, 'notes.delete').length, 2); // one failed attempt, one successful attempt
  assert.equal(breadcrumb(h), 'other.md');
  assert.deepEqual(Array.from(noteTree(h), (n) => n.path), ['other.md']);
});

test('context synchronization is debounced and contains the current draft', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.edit('First edit'); await h.flush(); await h.tick(200);
  h.edit('Latest draft'); await h.flush(); await h.tick(249);
  assert.equal(callsFor(h, 'context.sync').length, 0);
  await h.tick(1);
  assert.equal(callsFor(h, 'context.sync').length, 1);
  assert.equal(callsFor(h, 'context.sync')[0].payload.noteContent, 'Latest draft');
  assert.ok(h.find((n) => n.props.role === 'status' && n.children.includes('studio.contextSynced')));
});

test('quick AI prompts wait for the latest context acknowledgement', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => { if (op === 'context.sync' && p.vaultPath) await held.promise; return next(op, p); } });
  await openStudio(h); h.edit('Unsaved AI draft'); await h.flush();
  const sending = h.button('studio.aiSummarize').props.onClick(); await h.flush();
  assert.equal(h.prompts.length, 0);
  held.resolve(); await sending; await h.flush();
  assert.equal(h.prompts.length, 1);
  assert.equal(h.prompts[0].context.noteContent, 'Unsaved AI draft');
  assert.equal(h.prompts[0].sessionId, 'session-A');
});

test('context writes are serialized and a prompt waits for edits made during synchronization', async (t) => {
  const held = deferred(); let count = 0; let inflight = 0; let maxInflight = 0;
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op !== 'context.sync' || !p.vaultPath) return next(op, p);
    inflight++; maxInflight = Math.max(maxInflight, inflight);
    try { if (++count === 1) await held.promise; return await next(op, p); } finally { inflight--; }
  } });
  await openStudio(h); h.edit('first'); await h.flush(); await h.tick(250);
  h.edit('second'); await h.flush(); await h.tick(250);
  const sending = h.button('studio.aiSummarize').props.onClick(); await h.flush();
  assert.equal(count, 1); assert.equal(h.prompts.length, 0);
  held.resolve(); await sending; await h.flush();
  assert.equal(maxInflight, 1);
  assert.equal(h.prompts[0].context.noteContent, 'second');
});

test('failed context synchronization blocks the prompt and allows a retry', async (t) => {
  let failing = true;
  const h = await setup(t, { rpc: (op, p, next) => {
    if (op === 'context.sync' && p.vaultPath && failing) throw new Error('context offline');
    return next(op, p);
  } });
  await openStudio(h);
  await h.button('studio.aiSummarize').props.onClick(); await h.flush();
  assert.equal(h.prompts.length, 0);
  assert.ok(h.find((n) => n.props.role === 'status' && n.children.includes('studio.contextSyncError')));
  failing = false;
  await h.button('studio.aiSummarize').props.onClick(); await h.flush();
  assert.equal(h.prompts.length, 1);
});

test('switching sessions clears only the old context, and unmount clears the current one', async (t) => {
  const h = await setup(t); await openStudio(h); await h.tick(250);
  h.contexts.set('unrelated', { noteContent: 'keep' });
  h.find((n) => n.type === 'select' && n.props.value === 'session-A').props.onChange({ target: { value: 'history-A' } });
  await h.flush(); await h.tick(250);
  assert.equal(h.contexts.has('session-A'), false);
  assert.equal(h.contexts.has('history-A'), true);
  assert.equal(h.contexts.has('unrelated'), true);
  assert.ok(h.released.includes('session-A'));
  await h.unmount();
  assert.equal(h.contexts.has('history-A'), false);
  assert.equal(h.contexts.has('unrelated'), true);
});

test('a queued old context cannot reappear after leaving the workbench', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => { if (op === 'context.sync' && p.vaultPath) await held.promise; return next(op, p); } });
  await openStudio(h); await h.tick(250);
  h.find((n) => n.type === 'button' && n.children.some((c) => typeof c === 'string' && c.includes('studio.backToVaults'))).props.onClick();
  await h.flush(); held.resolve(); await h.flush();
  assert.equal(h.contexts.has('session-A'), false);
  assert.equal(callsFor(h, 'context.sync').at(-1).payload.vaultPath, null);
});

test('late search results cannot replace results for a later query', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op !== 'notes.search') return next(op, p);
    if (p.query === 'old') await held.promise;
    return { results: [{ path: p.query + '.md', title: p.query }] };
  } });
  await openStudio(h);
  const search = () => h.find((n) => n.props.placeholder === 'studio.searchPlaceholder');
  search().props.onChange({ target: { value: 'old' } }); await h.flush(); await h.tick(220);
  search().props.onChange({ target: { value: 'new' } }); await h.flush(); await h.tick(220);
  held.resolve(); await h.flush();
  assert.ok(h.find((n) => n.type === 'button' && n.children.some((child) => child?.children?.includes('new'))));
  assert.equal(h.find((n) => n.type === 'button' && n.children.some((child) => child?.children?.includes('old'))), undefined);
});

test('a late poll read cannot replace a subsequently opened note', async (t) => {
  const held = deferred(); let holdRead = false;
  const h = await setup(t, { rpc: async (op, p, next) => {
    if (op === 'notes.read' && p.notePath === 'a.md' && holdRead) await held.promise;
    return next(op, p);
  } });
  await openStudio(h); holdRead = true; h.bumpRevision(); await h.tick(2500);
  await h.openNote('other.md'); await h.flush();
  held.resolve(); await h.flush();
  assert.equal(breadcrumb(h), 'other.md');
  assert.equal(h.editor().props.value, 'Other A');
});

test('poll refreshes a clean note but preserves an unsaved local draft', async (t) => {
  const h = await setup(t); await openStudio(h);
  h.notes.get(h.vaults[0].path)[0].content = 'AI update'; h.bumpRevision(); await h.tick(2500);
  assert.equal(h.editor().props.value, 'AI update');
  h.edit('Local draft'); await h.flush();
  h.notes.get(h.vaults[0].path)[0].content = 'Another AI update'; h.bumpRevision(); await h.tick(2500);
  assert.equal(h.editor().props.value, 'Local draft');
});

test('context edits do not continually release and retain the same session', async (t) => {
  const h = await setup(t); await openStudio(h);
  for (const value of ['one', 'two', 'three']) { h.edit(value); await h.flush(); await h.tick(250); }
  assert.deepEqual(h.retained, ['session-A']);
  assert.deepEqual(h.released, []);
});

test('navigation waits for an in-flight save and then protects subsequent edits', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => { if (op === 'notes.write') await held.promise; return next(op, p); } });
  await openStudio(h); h.edit('Saving snapshot'); await h.flush();
  const saving = h.button('studio.save').props.onClick(); await h.flush();
  h.edit('Still editing'); await h.flush();
  const navigation = h.openNote('other.md'); await h.flush();
  assert.equal(h.modal(), undefined); assert.equal(breadcrumb(h), 'a.md');
  held.resolve(); await saving; await h.flush();
  assert.ok(h.modal()); assert.equal(h.editor().props.value, 'Still editing');
  await h.choose('cancel'); await navigation; await h.flush();
  assert.equal(breadcrumb(h), 'a.md');
});

test('a late new-session result cannot undo an explicit history-session selection', async (t) => {
  const held = deferred();
  const h = await setup(t, { createNewVaultSession: () => held.promise });
  await openStudio(h);
  h.find((n) => n.type === 'button' && n.children.some((c) => typeof c === 'string' && c.includes('studio.newChatSession'))).props.onClick();
  await h.flush();
  const select = h.find((n) => n.type === 'select' && n.props.value === '');
  select.props.onChange({ target: { value: 'history-A' } }); await h.flush();
  held.resolve('late-new-A'); await h.flush();
  assert.equal(h.retained.includes('late-new-A'), false);
  assert.equal(h.retained.at(-1), 'history-A');
  assert.equal(h.button('studio.aiSummarize').props.disabled, false);
});

test('a quick prompt is abandoned when its note changes during context synchronization', async (t) => {
  const held = deferred();
  const h = await setup(t, { rpc: async (op, p, next) => { if (op === 'context.sync' && p.vaultPath) await held.promise; return next(op, p); } });
  await openStudio(h);
  const sending = h.button('studio.aiSummarize').props.onClick(); await h.flush();
  await h.openNote('other.md'); await h.flush();
  held.resolve(); await sending; await h.flush();
  assert.equal(h.prompts.length, 0);
  assert.equal(breadcrumb(h), 'other.md');
});
