import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Exercise the shipped module and its handlers, with deterministic hooks and transport.
// These tests do not replace a full browser/DSH rendering check.
export async function clientHarness(options = {}) {
  let active;
  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat(Infinity) }; },
    useState(initial) {
      const state = active;
      const index = state.cursor++;
      if (!(index in state.hooks)) {
        const hook = { value: typeof initial === 'function' ? initial() : initial };
        hook.set = (next) => {
          const value = typeof next === 'function' ? next(hook.value) : next;
          if (!Object.is(hook.value, value)) { hook.value = value; state.dirty = true; }
        };
        state.hooks[index] = hook;
      }
      const hook = state.hooks[index];
      return [hook.value, hook.set];
    },
    useRef(value) { const state = active; const index = state.cursor++; return (state.hooks[index] ??= { current: value }); },
    useMemo(fn, deps) {
      const state = active;
      const index = state.cursor++;
      const old = state.hooks[index];
      if (!old || !sameDeps(old.deps, deps)) state.hooks[index] = { deps, value: fn() };
      return state.hooks[index].value;
    },
    useCallback(fn, deps) { return React.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const state = active;
      const index = state.cursor++;
      const old = state.hooks[index];
      if (!old || !sameDeps(old.deps, deps)) {
        const hook = { deps, effect: true, cleanup: old?.cleanup };
        state.hooks[index] = hook;
        state.effects.push({ hook, fn, cleanup: old?.cleanup });
      }
    },
  };
  let nextTimer = 1;
  let now = 0;
  const timers = new Map();
  const errors = [];
  const schedule = (fn, delay, interval = false) => {
    const id = nextTimer++;
    timers.set(id, { fn, delay, at: now + delay, interval });
    return id;
  };
  const listeners = new Map();
  let plugin;
  let Main;
  let dictionaries;
  const window = {
    __ModuleLoader__: { load(definition) { plugin = definition.factory((name) => { assert.equal(name, 'react'); return React; }); } },
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    getSelection: () => ({ toString: () => '' }),
  };
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window,
    setTimeout: (fn, delay) => schedule(fn, delay), clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, delay) => schedule(fn, delay, true), clearInterval: (id) => timers.delete(id),
    console,
  }, { filename: 'client.js' });
  plugin.apply({
    effect: (fn) => fn(),
    locale: { register(_ns, value) { dictionaries = value; return () => {}; }, bind: () => (key) => key },
    slots: {
      inject(_name, factory) { const value = factory(); if (value?.[Symbol.iterator]) for (const _ of value) { /* register generator entries */ } },
      register(meta, Component) { if (meta.name === 'main') Main = Component; return () => {}; },
    },
    connection: {}, workspaces: {}, sessions: {}, uiWorkspace: {}, layout: {},
  });
  const vaults = [
    { path: 'C:/test/A', name: 'A', exists: true },
    { path: 'C:/test/B', name: 'B', exists: true },
  ];
  const notes = new Map([
    [vaults[0].path, [
      { path: 'a.md', title: 'a', name: 'a.md', content: 'Saved A' },
      { path: 'other.md', title: 'other', name: 'other.md', content: 'Other A' },
    ]],
    [vaults[1].path, [{ path: 'b.md', title: 'b', name: 'b.md', content: 'Saved B' }]],
  ]);
  const calls = [];
  const prompts = [];
  const retained = [];
  const released = [];
  const contexts = new Map();
  let revision = 1;
  const noteData = (vaultPath, note) => ({ vaultPath, frontmatter: {}, tags: [], links: [], ...note });
  const defaultRpc = async (op, payload) => {
    if (op === 'vaults.list') return { vaults, revision };
    if (op === 'notes.list') {
      const items = notes.get(payload.vaultPath) || [];
      return { notes: items.map((n) => noteData(payload.vaultPath, n)), tree: items.map((n) => ({ type: 'note', ...n })), revision };
    }
    if (op === 'notes.read') {
      const note = notes.get(payload.vaultPath)?.find((n) => n.path === payload.notePath);
      if (!note) throw new Error('note not found');
      return noteData(payload.vaultPath, note);
    }
    if (op === 'notes.write') {
      const items = notes.get(payload.vaultPath);
      const old = items.find((n) => n.path === payload.notePath);
      if (old && payload.mode === 'create') throw new Error('already exists');
      const saved = { path: payload.notePath, name: payload.notePath, title: payload.notePath, content: payload.content };
      if (old) Object.assign(old, saved); else items.push(saved);
      revision++;
      return noteData(payload.vaultPath, saved);
    }
    if (op === 'notes.delete') {
      notes.set(payload.vaultPath, notes.get(payload.vaultPath).filter((n) => n.path !== payload.notePath));
      revision++;
      return { deleted: true };
    }
    if (op === 'notes.search') return { results: [] };
    if (op === 'status.poll') return { revision };
    if (op === 'context.sync') {
      assert.ok(payload.sessionId);
      if (payload.vaultPath) contexts.set(payload.sessionId, structuredClone(payload));
      else contexts.delete(payload.sessionId);
      return { synced: true };
    }
    throw new Error(`unexpected RPC: ${op}`);
  };
  const props = {
    t: (key) => key,
    callHost: async (op, payload) => {
      calls.push({ op, payload: structuredClone(payload) });
      return options.rpc ? options.rpc(op, payload, defaultRpc) : defaultRpc(op, payload);
    },
    pickDirectory: async () => null,
    ensureVaultSession: options.ensureVaultSession || (async (vaultPath) => `session-${vaultPath.slice(-1)}`),
    createNewVaultSession: options.createNewVaultSession || (async (vaultPath) => `new-${vaultPath.slice(-1)}`),
    retainSession: (sessionId) => {
      retained.push(sessionId);
      return { sessionId, release() { released.push(sessionId); }, binding: { session: {
        async prompt(content, mode) { prompts.push({ sessionId, content, mode, context: structuredClone(contexts.get(sessionId)) }); },
      } } };
    },
    openSessionInMain: options.openSessionInMain || (() => {}),
    useWorkspaces: () => ({ items: vaults.map((v) => ({ path: v.path, workspaceId: v.name, sessionIds: [`session-${v.name}`, `history-${v.name}`] })) }),
    useSessions: () => ({ byId: Object.fromEntries(vaults.flatMap((v) => [`session-${v.name}`, `history-${v.name}`].map((id) => [id, { id, title: id }]))) }),
    SessionProvider: () => null,
    renderSlot: () => null,
  };
  const state = { hooks: [], cursor: 0, effects: [], dirty: true, tree: null, mounted: true };
  function render() {
    state.cursor = 0;
    state.effects = [];
    state.dirty = false;
    active = state;
    state.tree = Main(props);
    active = null;
    for (const effect of state.effects) effect.cleanup?.();
    for (const effect of state.effects) effect.hook.cleanup = effect.fn();
  }
  async function flush() {
    for (let i = 0; i < 80; i++) { await Promise.resolve(); if (state.mounted && state.dirty) render(); }
    assert.equal(errors.length, 0, errors[0]?.stack);
    assert.ok(!state.mounted || !state.dirty, 'render did not settle');
  }
  function all(predicate, node) {
    if (arguments.length === 1) node = state.tree;
    if (!node || typeof node !== 'object') return [];
    return [...(predicate(node) ? [node] : []), ...(node.children || []).flatMap((child) => all(predicate, child))];
  }
  function find(predicate) { return all(predicate)[0]; }
  function button(label) {
    const result = find((n) => n.type === 'button' && n.children.includes(label));
    assert.ok(result, `missing button ${label}`);
    return result;
  }
  const api = {
    vaults, notes, calls, prompts, retained, released, contexts, dictionaries, props, flush, all, find, button,
    tree: () => state.tree,
    editor: () => find((n) => n.type === 'textarea'),
    modal: () => find((n) => n.type?.name === 'UnsavedChangesDialog'),
    openVault(index) {
      const select = find((n) => n.type === 'select' && vaults.some((v) => n.props.value === v.path));
      if (select) return select.props.onChange({ target: { value: vaults[index].path } });
      return all((n) => n.type === 'button' && n.children.includes('vaults.openStudio'))[index].props.onClick();
    },
    openNote(notePath) { return find((n) => n.type?.name === 'NoteTreeNodes').props.onSelectNote(notePath); },
    edit(value) { const editor = api.editor(); assert.ok(editor); editor.props.onChange({ target: { value } }); },
    choose(choice) { assert.ok(api.modal(), 'missing unsaved-changes dialog'); return api.modal().props.onChoice(choice); },
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        now = timer.at;
        if (timer.interval) timer.at += timer.delay; else timers.delete(id);
        try { Promise.resolve(timer.fn()).catch((err) => errors.push(err)); } catch (err) { errors.push(err); }
        await flush();
      }
      now = end;
      await flush();
    },
    dispatch(name, event) { for (const fn of listeners.get(name) || []) fn(event); },
    async unmount() {
      state.mounted = false;
      for (const hook of state.hooks) if (hook.effect) hook.cleanup?.();
      await flush();
    },
    bumpRevision() { revision++; },
    async rerender() { render(); await flush(); },
  };
  render();
  await flush();
  return api;
}

export async function openStudio(h, index = 0) {
  const opening = h.openVault(index);
  await h.flush();
  await opening;
  await h.flush();
  h.button('studio.mode.edit').props.onClick();
  await h.flush();
}
