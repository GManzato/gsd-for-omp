'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const extension = require('../src/extension.cjs');

// Tests that exercise the update notice inject their own env and version source.
process.env.GSD_FOR_OMP_NO_UPDATE_CHECK = '1';

function schema() {
  return {
    default(value) {
      if (value !== null && typeof value === 'object') {
        throw new TypeError('Mutable schema defaults must use a factory');
      }
      return this;
    },
    optional() { return this; },
  };
}

function mockPi() {
  const commands = new Map();
  const tools = new Map();
  const events = new Map();
  const renderers = new Map();
  const shortcuts = new Map();
  const flags = new Map();
  class MockText {
    constructor(text, x, y) {
      this.text = text;
      this.x = x;
      this.y = y;
    }
  }
  class MockContainer {
    constructor() { this.children = []; }
    addChild(child) { this.children.push(child); }
    invalidate() {}
  }
  return {
    commands,
    tools,
    events,
    renderers,
    shortcuts,
    flags,
    pi: { Text: MockText, Container: MockContainer },
    zod: {
      object: schema,
      string: schema,
      boolean: schema,
      array: schema,
    },
    registerCommand(name, contract) { commands.set(name, contract); },
    registerTool(contract) { tools.set(contract.name, contract); },
    registerMessageRenderer(name, renderer) { renderers.set(name, renderer); },
    registerShortcut(name, contract) { shortcuts.set(name, contract); },
    registerFlag(name, contract) { flags.set(name, contract.default); },
    getFlag(name) { return flags.get(name); },
    on(name, handler) { events.set(name, handler); },
    async sendMessage() {},
    getSessionName() { return ''; },
    async setSessionName() {},
  };
}

test('registers native message renderers and updates the OMP status surface', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-renderer-'));
  try {
    fs.mkdirSync(path.join(root, '.planning'), { recursive: true });
    fs.writeFileSync(path.join(root, '.planning', 'STATE.md'), '# State\\n');
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    assert.equal(pi.renderers.has('gsd-status-summary'), true);
    const rendered = pi.renderers.get('gsd-status-summary')(
      { customType: 'gsd-status-summary', content: 'GSD Project Status' },
      { expanded: false },
      { fg: (tone, text) => `<${tone}>${text}`, bold: (text) => `**${text}**` },
    );
    assert.equal(rendered.text, '**<accent>GSD · Status Summary**\nGSD Project Status');

    const statuses = [];
    const workingMessages = [];
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: {
        setWidget() {},
        setStatus(key, text) { statuses.push([key, text]); },
        setWorkingMessage(text) { workingMessages.push(text); },
        theme: { fg: (_tone, text) => text },
      },
    };
    await pi.events.get('session_start')({}, ctx);
    assert.equal(statuses.at(-1)[0], 'gsd');
    assert.match(statuses.at(-1)[1], /STATE ERROR/);
    assert.equal(workingMessages.at(-1), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('uses askDialog for native continuation choices when select is absent', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-ask-dialog-'));
  try {
    fs.mkdirSync(path.join(root, '.planning'), { recursive: true });
    fs.writeFileSync(path.join(root, '.planning', 'STATE.md'), '# State\\n');
    fs.writeFileSync(path.join(root, '.planning', '.omp-next-action.json'), JSON.stringify({ command: '/gsd-status', label: 'Show status' }));
    const questions = [];
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: {
        askDialog: async (received) => {
          questions.push(received);
          return { kind: 'submit', results: [{ id: 'choice', question: received[0].question, options: [], multi: false, selectedOptions: [received[0].options[0].label] }] };
        },
      },
    };
    await pi.commands.get('gsd-next').handler('', ctx);
    assert.equal(questions.length, 1);
    assert.equal(questions[0][0].id, 'choice');
    assert.equal(sent[0].customType, 'gsd-native-continuation');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('exposes the projected GSD skill root through resources_discover', () => {
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-resources-'));
  try {
    const skillsRoot = path.join(runtimeRoot, 'skills');
    fs.mkdirSync(skillsRoot);
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot });
    const result = pi.events.get('resources_discover')({ type: 'resources_discover', cwd: runtimeRoot, reason: 'startup' }, { cwd: runtimeRoot });
    assert.deepEqual(result, { skillPaths: [skillsRoot] });
  } finally {
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  }
});

test('shows context and async-job state and delegates confirmed abort to OMP', async () => {
  const root = gsdProjectRoot();
  try {
    const sent = [];
    const statuses = [];
    const workingMessages = [];
    let aborts = 0;
    let compactions = 0;
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = {
      cwd: root,
      hasUI: true,
      getContextUsage: () => ({ tokens: 920, contextWindow: 1000, percent: 92 }),
      getAsyncJobSnapshot: () => ({ running: [{ id: 'job_1', type: 'task', status: 'running', label: 'Plan', startTime: Date.now() }], recent: [], delivery: {} }),
      isIdle: () => false,
      compact: async () => { compactions += 1; },
      abort: () => { aborts += 1; },
      ui: {
        setWidget() {},
        setStatus(key, text) { statuses.push([key, text]); },
        setWorkingMessage(text) { workingMessages.push(text); },
        confirm: async () => true,
        theme: { fg: (_tone, text) => text },
      },
    };

    await pi.events.get('auto_compaction_start')({ type: 'auto_compaction_start', reason: 'threshold', action: 'context-full' }, ctx);
    assert.match(statuses.at(-1)[1], /compacting/);
    assert.equal(workingMessages.at(-1), 'GSD: compacting context');

    await pi.commands.get('gsd-status').handler('', ctx);
    assert.match(sent[0].content, /Context: 920\/1000 \(near limit\)/);
    assert.match(sent[0].content, /OMP tasks: 1 async task running/);
    await pi.commands.get('gsd-status').handler('--compact', ctx);
    assert.equal(compactions, 1);
    assert.equal(sent.at(-1).customType, 'gsd-native-compact');
    assert.match(sent.at(-1).content, /compaction completed/);

    await pi.commands.get('gsd-status').handler('--stop', ctx);
    assert.equal(aborts, 1);
    assert.equal(sent.at(-1).customType, 'gsd-native-abort');
    assert.match(sent.at(-1).content, /was asked to stop/);

    await pi.events.get('auto_compaction_end')({ type: 'auto_compaction_end', action: 'context-full', aborted: false, willRetry: false }, ctx);
    assert.equal(workingMessages.at(-1), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tracks OMP Goal Mode events in the GSD status surface', async () => {
  const root = gsdProjectRoot();
  try {
    const statuses = [];
    const widgets = [];
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: {
        setWidget(_key, lines) { widgets.push(lines); },
        setStatus(key, text) { statuses.push([key, text]); },
        setWorkingMessage() {},
        theme: { fg: (_tone, text) => text },
      },
    };
    const goal = {
      id: 'goal_1',
      objective: 'Ship the native integration',
      status: 'active',
      tokensUsed: 1234,
      tokenBudget: 5000,
      timeUsedSeconds: 7,
      createdAt: 1,
      updatedAt: 2,
    };
    await pi.events.get('goal_updated')({ type: 'goal_updated', goal, state: { enabled: true, mode: 'active', goal } }, ctx);
    assert.match(statuses.at(-1)[1], /GOAL active 1,234\/5,000/);
    const plain = widgets.at(-1).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    assert.match(plain, /GOAL\s+active/);
    assert.match(plain, /Ship the nati/);
    assert.match(plain, /1,234\/5,000/);
    assert.match(plain, /\/goal pause/);

    await pi.commands.get('gsd-status').handler('', ctx);
    assert.match(sent.at(-1).content, /OMP Goal: active · Ship the native integration/);
    assert.match(sent.at(-1).content, /Goal budget: 1,234\/5,000, 3,766 remaining/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('restores Goal Mode from the OMP session journal when no getter exists', async () => {
  const root = gsdProjectRoot();
  try {
    const statuses = [];
    const widgets = [];
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const goal = {
      id: 'goal_2',
      objective: 'Keep the GSD project moving',
      status: 'paused',
      tokensUsed: 80,
      tokenBudget: 100,
      timeUsedSeconds: 2,
      createdAt: 1,
      updatedAt: 2,
    };
    const ctx = {
      cwd: root,
      hasUI: true,
      sessionManager: {
        getEntries: () => [
          { type: 'mode_change', mode: 'none' },
          { type: 'mode_change', mode: 'goal_paused', data: { goal } },
        ],
      },
      ui: {
        setWidget(_key, lines) { widgets.push(lines); },
        setStatus(key, text) { statuses.push([key, text]); },
        setWorkingMessage() {},
        theme: { fg: (_tone, text) => text },
      },
    };
    await pi.events.get('session_start')({}, ctx);
    assert.match(statuses.at(-1)[1], /GOAL paused 80\/100/);
    const plain = widgets.at(-1).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    assert.match(plain, /GOAL\s+paused/);
    assert.match(plain, /Keep the GSD/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('holds GSD continuation while an OMP Goal Mode objective is active', async () => {
  const root = gsdProjectRoot();
  try {
    const actionPath = path.join(root, '.planning', '.omp-next-action.json');
    fs.writeFileSync(actionPath, JSON.stringify({ command: '/gsd-plan-phase 2', label: 'Plan Phase 2' }));
    const sent = [];
    let selected = 0;
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const goal = {
      id: 'goal_3',
      objective: 'Run the overarching objective',
      status: 'active',
      tokensUsed: 1,
      tokenBudget: 20,
      timeUsedSeconds: 0,
      createdAt: 1,
      updatedAt: 2,
    };
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: { select: async () => { selected += 1; return 'Plan Phase 2'; } },
    };
    await pi.events.get('goal_updated')({ type: 'goal_updated', goal, state: { enabled: true, mode: 'active', goal } }, ctx);
    await pi.commands.get('gsd-next').handler('', ctx);
    assert.equal(selected, 0, 'Goal Mode must suppress the GSD continuation selector');
    assert.equal(sent.at(-1).customType, 'gsd-goal-mode-active');
    assert.match(sent.at(-1).content, /\/goal pause/);
    assert.equal(fs.existsSync(actionPath), true, 'the pending GSD action remains available');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reports an active Goal Mode instead of claiming idle when stopping GSD', async () => {
  const root = gsdProjectRoot();
  try {
    const sent = [];
    let aborts = 0;
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const goal = {
      id: 'goal_4',
      objective: 'Keep the agent focused',
      status: 'active',
      tokensUsed: 0,
      timeUsedSeconds: 0,
      createdAt: 1,
      updatedAt: 2,
    };
    const ctx = {
      cwd: root,
      hasUI: true,
      isIdle: () => true,
      abort: () => { aborts += 1; },
      ui: {},
    };
    await pi.events.get('goal_updated')({ type: 'goal_updated', goal, state: { enabled: true, mode: 'active', goal } }, ctx);
    await pi.commands.get('gsd-status').handler('--stop', ctx);
    assert.equal(aborts, 0);
    assert.equal(sent.at(-1).customType, 'gsd-goal-mode-active');
    assert.match(sent.at(-1).content, /No GSD turn is currently running/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('keeps the extension loadable when a host rejects goal_updated registration', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-goal-legacy-'));
  try {
    const pi = mockPi();
    const registerEvent = pi.on;
    pi.on = (name, handler) => {
      if (name === 'goal_updated') throw new Error('legacy host has no Goal Mode event');
      return registerEvent(name, handler);
    };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    assert.equal(pi.events.has('session_start'), true);
    assert.equal(pi.events.has('tool_call'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('routes native session controls through the existing GSD status command', async () => {
  const root = gsdProjectRoot();
  try {
    const sent = [];
    const actions = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = {
      cwd: root,
      hasUI: true,
      waitForIdle: async () => { actions.push('idle'); },
      branch: async (entryId) => { actions.push(['branch', entryId]); return { cancelled: false }; },
      navigateTree: async (entryId, options) => { actions.push(['tree', entryId, options.summarize]); return { cancelled: false }; },
      switchSession: async (sessionPath) => { actions.push(['switch', sessionPath]); return { cancelled: false }; },
      reload: async () => { actions.push('reload'); },
      ui: { confirm: async () => true },
    };
    await pi.commands.get('gsd-status').handler('--branch entry_1', ctx);
    await pi.commands.get('gsd-status').handler('--tree entry_2 --summarize', ctx);
    await pi.commands.get('gsd-status').handler('--switch /tmp/omp-session.json', ctx);
    await pi.commands.get('gsd-status').handler('--reload', ctx);
    assert.deepEqual(actions, [
      'idle', ['branch', 'entry_1'],
      'idle', ['tree', 'entry_2', true],
      'idle', ['switch', '/tmp/omp-session.json'],
      'idle', 'reload',
    ]);
    assert.equal(sent.length, 4);
    assert.equal(sent.every((message) => message.customType === 'gsd-native-session'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('opens the native status overlay and can edit the pending action', async () => {
  const root = gsdProjectRoot();
  try {
    fs.writeFileSync(path.join(root, '.planning', '.omp-next-action.json'), JSON.stringify({ command: '/gsd-status', label: 'Show status' }));
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    assert.equal(pi.shortcuts.has('ctrl+shift+g'), true);
    assert.equal(pi.flags.has('gsd-status'), true);
    let overlays = 0;
    let editorCalls = 0;
    let editorText = null;
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: {
        custom: async (factory) => {
          overlays += 1;
          let result;
          const component = factory({ requestRender() {} }, { fg: (_tone, text) => text, bold: (text) => text }, {}, (value) => { result = value; });
          component.handleInput('e');
          return result;
        },
        editor: async () => {
          editorCalls += 1;
          return '/gsd-status';
        },
        setEditorText(value) { editorText = value; },
        notify() {},
      },
    };
    await pi.shortcuts.get('ctrl+shift+g').handler(ctx);
    assert.equal(overlays, 1);
    assert.equal(editorCalls, 1);
    assert.equal(editorText, '/gsd-status');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('specializes projected skills with native validation, completions, and session setup', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-projected-'));
  try {
    const sent = [];
    for (const name of ['gsd-config', 'gsd-review', 'gsd-explore']) {
      const dir = path.join(root, 'skills', name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: test\n---\n`);
    }
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const configCommand = pi.commands.get('gsd-config');
    assert.deepEqual(configCommand.getArgumentCompletions('--a').map(({ value }) => value), ['--advanced']);
    await pi.commands.get('gsd-review').handler('--invalid', { cwd: root });
    assert.equal(sent[0].customType, 'gsd-projected-skill-input-error');
    await pi.commands.get('gsd-explore').handler('status widget', { cwd: root });
    assert.equal(sent[1].customType, 'gsd-native-skill-command');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

 test('registers commands, tool, and lifecycle hooks on the OMP ExtensionAPI', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-extension-'));
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    assert.equal(pi.commands.has('gsd'), true);
    assert.equal(pi.commands.has('gsd-next'), true);
    assert.equal(pi.commands.has('gsd-plan-phase'), true);
    assert.equal(pi.commands.size >= 39, true);
    assert.equal(pi.commands.has('omp-native'), false);
    assert.equal(pi.tools.has('gsd_invoke'), true);
    assert.equal(pi.tools.get('gsd_invoke').loadMode, 'discoverable');
    assert.equal(pi.events.has('session_start'), true);
    assert.equal(pi.events.has('tool_call'), true);
    assert.equal(pi.events.has('tool_result'), true);
    assert.equal(extension._internals.eos.profile, 'programmatic-cli');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

 test('points GSD_AGENTS_DIR at the OMP agents projection so the gsd-core agent check is not a false negative', () => {
  // gsd-core's checkAgentsInstalled('omp') resolves the agents dir from the
  // runtime home; 'omp' is not a registered runtime, so it falls back to
  // ~/.claude/agents and reports every GSD agent missing. The extension must
  // export GSD_AGENTS_DIR = <runtimeRoot>/agents so init.progress /
  // init.new-project see the projected agents (research/roadmap etc.).
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-agents-'));
  const prior = process.env.GSD_AGENTS_DIR;
  try {
    delete process.env.GSD_AGENTS_DIR;
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    assert.equal(
      process.env.GSD_AGENTS_DIR,
      path.join(root, 'agents'),
      'extension must export GSD_AGENTS_DIR pointing at its projected agents dir',
    );
  } finally {
    if (prior === undefined) delete process.env.GSD_AGENTS_DIR;
    else process.env.GSD_AGENTS_DIR = prior;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('uses OMP-managed timers for gsd_invoke progress updates', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-managed-timer-'));
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const timer = {};
    let scheduled;
    let cleared;
    let updates = 0;
    const ctx = {
      cwd: root,
      setInterval(callback, milliseconds) {
        scheduled = { callback, milliseconds };
        return timer;
      },
      clearTimer(handle) {
        cleared = handle;
      },
    };

    const result = await pi.tools.get('gsd_invoke').execute(
      'tool-call',
      { family: 'query', subcommand: 'help', args: [] },
      new AbortController().signal,
      () => { updates += 1; },
      ctx,
    );

    assert.equal(typeof scheduled.callback, 'function');
    assert.equal(scheduled.milliseconds, 250);
    assert.equal(cleared, timer);
    assert.equal(updates, 1);
    assert.equal(Array.isArray(result.content), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('phase argument completion reads the active command context cwd', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-completion-cwd-'));
  try {
    fs.mkdirSync(path.join(root, '.planning'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.planning', 'ROADMAP.md'),
      '- [ ] **Phase 7: Context-aware phase**\n',
    );
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const completions = pi.commands.get('gsd-discuss-phase').getArgumentCompletions('', { cwd: root });
    assert.deepEqual(completions?.map(({ value }) => value), ['07']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('gsd_invoke resolves promptly when its abort signal is already set', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-abort-'));
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const controller = new AbortController();
    controller.abort();
    const result = await pi.tools.get('gsd_invoke').execute(
      'abort-call',
      { family: 'query', subcommand: 'help', args: [] },
      controller.signal,
      null,
      { cwd: root },
    );
    assert.equal(result.details.cancelled, true);
    assert.equal(result.content[0].text, 'GSD command cancelled.');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('gsd slash command routes empty input to the GSD CLI help surface', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-gsd-help-'));
  try {
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get('gsd').handler('', { cwd: root });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].details.ok, true);
    assert.match(sent[0].details.stdout, /Usage: gsd-tools/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function gsdProjectRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-task-track-'));
  fs.mkdirSync(path.join(root, '.planning'), { recursive: true });
  fs.writeFileSync(path.join(root, '.planning', 'STATE.md'), '# State\n');
  return root;
}

function taskSpawnCall(toolCallId, names) {
  return {
    toolName: 'task',
    toolCallId,
    input: {
      context: 'phase execution',
      tasks: names.map((name) => ({ name, agent: 'gsd-executor', task: 'do work' })),
    },
  };
}

test('does not count ordinary OMP task lifecycle as GSD activity', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root, hasUI: false };
    const event = {
      type: 'tool_execution_start',
      toolName: 'task',
      toolCallId: 'ordinary_task',
      args: { task: 'inspect a fixture', agent: 'scout', name: 'ordinary-task' },
    };
    await pi.events.get('tool_execution_start')(event, ctx);
    await pi.events.get('tool_execution_update')({
      ...event,
      type: 'tool_execution_update',
      partialResult: { details: { progress: [{ id: 'ordinary-task', agent: 'scout', status: 'running' }] } },
    }, ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 0);
    assert.deepEqual(extension._internals._nativeTaskExecutionSnapshot(root), { activeCalls: 0, trackedTasks: 0, updatingTasks: 0 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tracks native task execution lifecycle and keeps legacy tracking idempotent', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root };
    const args = {
      context: 'phase execution',
      tasks: [{ name: 'Phase1Plan10Executor', agent: 'gsd-executor', task: 'do work' }],
    };
    await pi.events.get('tool_call')(taskSpawnCall('call_lifecycle', ['Phase1Plan10Executor']), ctx);
    await pi.events.get('tool_execution_start')({
      type: 'tool_execution_start',
      toolName: 'task',
      toolCallId: 'call_lifecycle',
      args,
      intent: 'Execute the next plan',
    }, ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 1, 'legacy and lifecycle events share one task reference');
    assert.deepEqual(extension._internals._nativeTaskExecutionSnapshot(root), { activeCalls: 1, trackedTasks: 1, updatingTasks: 0 });

    await pi.events.get('tool_execution_update')({
      type: 'tool_execution_update',
      toolName: 'task',
      toolCallId: 'call_lifecycle',
      args,
      partialResult: {
        content: [{ type: 'text', text: 'running' }],
        details: { progress: [{ id: 'Phase1Plan10Executor', agent: 'gsd-executor', status: 'running', currentTool: 'read' }] },
      },
    }, ctx);
    assert.equal(extension._internals._nativeTaskExecutionSnapshot(root).updatingTasks, 1);
    assert.match(extension._internals.widgetLines(root).join('\n'), /live/);

    await pi.events.get('tool_execution_end')({
      type: 'tool_execution_end',
      toolName: 'task',
      toolCallId: 'call_lifecycle',
      result: {
        content: [{ type: 'text', text: 'done' }],
        details: { results: [{ id: 'Phase1Plan10Executor', agent: 'gsd-executor', exitCode: 0, output: '' }] },
      },
      isError: false,
    }, ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 0, 'execution end settles synchronous task');
    assert.deepEqual(extension._internals._nativeTaskExecutionSnapshot(root), { activeCalls: 0, trackedTasks: 0, updatingTasks: 0 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detached GSD task releases its tracked id when the job settles (no stale count)', async () => {
  // Regression: trackGsdTaskRequest keys on task `name` (agent registry id) but
  // job-completion events key on `jobId` (AsyncJob.jobId != agentId). Without
  // bridging at the spawn ack, every detached task leaked a name entry and
  // /gsd-next was permanently blocked by a stale count.
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const count = () => extension._internals._nativeTaskActivityCount(root);
    const toolCall = pi.events.get('tool_call');
    const toolResult = pi.events.get('tool_result');
    const ctx = { cwd: root };

    await toolCall(taskSpawnCall('call_1', ['Phase1Plan01Executor', 'Phase1Plan02Executor']), ctx);
    assert.equal(count(), 2, 'two names tracked at spawn');

    await toolResult({
      toolName: 'task', toolCallId: 'call_1', isError: false, content: [],
      details: {
        async: { state: 'running', jobId: 'job_1', type: 'task' },
        progress: [
          { id: 'Phase1Plan01Executor', agent: 'gsd-executor', status: 'running' },
          { id: 'Phase1Plan02Executor', agent: 'gsd-executor', status: 'running' },
        ],
      },
    }, ctx);
    assert.equal(count(), 1, 'spawn ack swaps two names -> one jobId');

    await toolResult({
      toolName: 'job', toolCallId: 'call_2', isError: false, content: [],
      details: { jobs: [{ id: 'job_1', type: 'task', status: 'completed', label: 'p1', durationMs: 1 }] },
    }, ctx);
    assert.equal(count(), 0, 'job completion releases the bridged jobId');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('synchronous GSD task releases on terminal tool_result', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const count = () => extension._internals._nativeTaskActivityCount(root);
    const ctx = { cwd: root };

    await pi.events.get('tool_call')(taskSpawnCall('call_s', ['Phase1Plan03Executor']), ctx);
    assert.equal(count(), 1, 'name tracked at spawn');

    await pi.events.get('tool_result')({
      toolName: 'task', toolCallId: 'call_s', isError: false, content: [],
      details: { results: [{ id: 'Phase1Plan03Executor', agent: 'gsd-executor', exitCode: 0, output: '' }] },
    }, ctx);
    assert.equal(count(), 0, 'sync completion clears the tracked name');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('failed GSD task request releases tracked names', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const count = () => extension._internals._nativeTaskActivityCount(root);
    const ctx = { cwd: root };

    await pi.events.get('tool_call')(taskSpawnCall('call_f', ['Phase1Plan04Executor']), ctx);
    assert.equal(count(), 1);

    await pi.events.get('tool_result')({
      toolName: 'task', toolCallId: 'call_f', isError: true, content: [],
    }, ctx);
    assert.equal(count(), 0, 'errored spawn releases the tracked name');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('renders a two-line OMP status hint instead of a dense task dashboard', async () => {
  const root = gsdProjectRoot();
  try {
    fs.writeFileSync(
      path.join(root, '.planning', 'STATE.md'),
      '---\nstatus: executing\nprogress:\n  total_plans: 4\n  completed_plans: 2\n---\nPhase: 2 of 3 (Build)\nStatus: executing\n\n## Concerns\n- first concern\n- second concern\n',
    );
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root };
    await pi.events.get('tool_call')(taskSpawnCall('call_widget', ['Phase1Plan06Executor']), ctx);
    const plain = extension._internals.widgetLines(root).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    assert.deepEqual(plain.split('\n'), [
      'GSD / OMP  RUNNING',
      '1 active · 2 concerns · /gsd-status',
    ]);
    assert.doesNotMatch(plain, /PHASE|PLANS|TASKS|RISK|├─|└─|GSD · OMP Native|OMP native execution active|native tasks running|⚠|⛔/);
    const lines = plain.split('\n');
    assert.equal(lines.length <= 2, true);
    assert.equal(lines.some((line) => line.length > 44), false);
    assert.equal(lines.some((line) => /\s$/.test(line)), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('gsd-next does not advance while a native GSD task is still running', async () => {
  // /gsd-next must check native task activity BEFORE dispatching a saved
  // continuation, mirroring chooseNextAction. Otherwise it spawns the next
  // phase on top of in-flight executor tasks.
  const root = gsdProjectRoot();
  fs.writeFileSync(
    path.join(root, '.planning', '.omp-next-action.json'),
    JSON.stringify({ command: 'gsd-plan-phase 2', label: 'Plan Phase 2' }),
  );
  try {
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root, hasUI: true, ui: {} };

    await pi.events.get('tool_call')(taskSpawnCall('call_run', ['Phase1Plan05Executor']), ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 1, 'task tracked');

    await pi.commands.get('gsd-next').handler({}, ctx);
    assert.equal(sent.length, 1, 'gsd-next emitted exactly one message');
    assert.equal(sent[0].customType, 'gsd-native-tasks-active',
      'gsd-next reports active tasks instead of dispatching the saved continuation');
    assert.match(sent[0].content, /\/gsd-status/);
    assert.doesNotMatch(sent[0].content, /\/omp-native/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ignores malformed task requests without a call id', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.events.get('tool_call')({
      toolName: 'task',
      input: { tasks: [{ name: 'Phase1Plan07Executor', agent: 'gsd-executor', task: 'do work' }] },
    }, { cwd: root });
    assert.equal(extension._internals._nativeTaskActivityCount(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('keeps queued native jobs active and tolerates non-array tool content', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root };
    await pi.events.get('tool_call')(taskSpawnCall('call_queue', ['Phase1Plan08Executor']), ctx);
    await pi.events.get('tool_result')({
      toolName: 'job',
      details: { jobs: [{ id: 'Phase1Plan08Executor', status: 'queued' }] },
      content: 'not-an-array',
    }, ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 1);
    await pi.events.get('tool_result')({
      toolName: 'job',
      details: { jobs: [{ id: 'Phase1Plan08Executor', status: 'completed' }] },
      content: [],
    }, ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('phase launchers preserve --ws and reject ambiguous or unsafe selections before dispatch', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-phase-ws-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.planning', 'workstreams', 'api'), { recursive: true });
  const pi = mockPi();
  const sent = [];
  pi.sendMessage = async (message, delivery) => sent.push({ ...message, ...delivery });
  extension(pi, { runtime: 'omp', runtimeRoot: root });
  const ctx = { cwd: root, ui: { confirm: async () => true } };
  for (const [command, args] of Object.entries({
    'plan-phase': '2', 'discuss-phase': '2 --auto', 'execute-phase': '2 --wave 1 --interactive',
    'verify-work': '2', 'spec-phase': '2', 'ui-phase': '2', 'mvp-phase': '2 --force',
    'ai-integration-phase': '2', 'validate-phase': '2 --text', 'secure-phase': '2',
    'ui-review': '2', 'eval-review': '2', 'code-review': '2 --depth=deep', 'add-tests': '2',
    phase: '--remove 2', autonomous: '--only 2', undo: '--phase 02',
  })) {
    await pi.commands.get(`gsd-${command}`).handler(`${args} --ws api`, ctx);
    const result = sent.pop();
    assert.equal(result.triggerTurn, true, command);
    assert.ok(result.content.includes(`${args} --ws api`), command);
  }
  for (const input of ['2 --ws', '2 --ws ../bad', '2 --ws api --ws other', '2 --ws=api --ws=api']) {
    await pi.commands.get('gsd-plan-phase').handler(input, ctx);
    const result = sent.pop();
    assert.equal(result.triggerTurn, false);
    assert.equal(result.customType, 'gsd-workstream-input-error');
  }
  await pi.commands.get('gsd:execute-phase').handler('2 --ws api', ctx);
  assert.match(sent.pop().content, /2 --ws api/);
  const write = (file) => pi.events.get('tool_call')({ toolName: 'write', input: { path: file } }, ctx);
  assert.notEqual((await write('.planning/workstreams/api/STATE.md'))?.block, true);
  assert.equal((await write('.planning/workstreams/other/STATE.md')).block, true);
});

test('phase pickers use CLI, environment, session then shared workstream without a root roadmap', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-picker-ws-'));
  const { GSD_CORE } = require('../src/extension/engine.cjs');
  const lib = path.join(GSD_CORE, 'bin', 'lib');
  const { resolveProjectContext } = require(path.join(lib, 'project-context.cjs'));
  const { createSessionScopedPointerAdapter } = require(path.join(lib, 'active-workstream-store.cjs'));
  const old = { GSD_SESSION_KEY: process.env.GSD_SESSION_KEY, GSD_WORKSTREAM: process.env.GSD_WORKSTREAM };
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  process.env.GSD_SESSION_KEY = 'picker-test';
  delete process.env.GSD_WORKSTREAM;
  for (const [name, number] of Object.entries({ shared: 1, session: 2, env: 3, api: 4 })) {
    const dir = path.join(root, '.planning', 'workstreams', name);
    const phase = path.join(dir, 'phases', `0${number}-demo`);
    fs.mkdirSync(phase, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ROADMAP.md'), `- [ ] **Phase ${number}: ${name}**\n`);
    for (const type of ['CONTEXT', 'RESEARCH']) fs.writeFileSync(path.join(phase, `0${number}-${type}.md`), type);
  }
  fs.writeFileSync(path.join(root, '.planning', 'active-workstream'), 'shared\n');
  const pointer = createSessionScopedPointerAdapter(resolveProjectContext(root));
  t.after(() => pointer.clear());
  const pi = mockPi();
  const sent = [];
  pi.sendMessage = async (message) => sent.push(message.content);
  extension(pi, { runtime: 'omp', runtimeRoot: root });
  const plan = pi.commands.get('gsd-plan-phase');
  const ctx = { cwd: root, hasUI: true, ui: { select: async (_, choices) => choices[0].label } };
  const completion = () => plan.getArgumentCompletions('', ctx)[0];
  assert.equal(completion().value, '01');
  assert.match(completion().description, /CONTEXT ready · RESEARCH ready/);
  pointer.write('session');
  await plan.handler('', ctx);
  assert.match(sent.pop(), /02 --ws session/);
  process.env.GSD_WORKSTREAM = 'env';
  assert.equal(completion().value, '03');
  await Promise.all([plan.handler('--ws api', ctx), plan.handler('', ctx)]);
  assert.ok(sent.some((prompt) => prompt.includes('04 --ws api')));
  assert.ok(sent.some((prompt) => prompt.includes('03 --ws env')));
  await pi.commands.get('gsd-ui-phase').handler('--ws api --auto', ctx);
  assert.match(sent.pop(), /04 --auto --ws api/);
  assert.equal(process.env.GSD_WORKSTREAM, 'env');
  assert.equal(pointer.read(), 'session');
});

test('status reads the active workstream planning paths', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-workstream-'));
  const workstreamPath = path.join(root, '.planning', 'workstreams', 'demo');
  const priorWorkstream = process.env.GSD_WORKSTREAM;
  try {
    fs.mkdirSync(workstreamPath, { recursive: true });
    fs.writeFileSync(path.join(workstreamPath, 'PROJECT.md'), '# Demo\n');
    fs.writeFileSync(path.join(workstreamPath, 'ROADMAP.md'), '- [ ] **Phase 2: Workstream phase**\n');
    fs.writeFileSync(
      path.join(workstreamPath, 'STATE.md'),
      '---\ncurrent_phase: 2\nstatus: executing\ntotal_plans: 1\ncompleted_plans: 0\n---\nStatus: executing\n',
    );
    fs.writeFileSync(path.join(workstreamPath, 'config.json'), '{}\n');
    process.env.GSD_WORKSTREAM = 'demo';
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get('gsd-status').handler('', { cwd: root });
    assert.match(sent[0].content, /Phase: 2/);
  } finally {
    if (priorWorkstream === undefined) delete process.env.GSD_WORKSTREAM;
    else process.env.GSD_WORKSTREAM = priorWorkstream;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('status summary reads nested progress and level-three risks', async () => {
  const root = gsdProjectRoot();
  try {
    fs.writeFileSync(
      path.join(root, '.planning', 'STATE.md'),
      [
        '---',
        'status: planning',
        'progress:',
        '  total_plans: 4',
        '  completed_plans: 2',
        '  percent: 50',
        '---',
        '',
        '# Project State',
        '',
        '## Current Position',
        '',
        'Phase: 2 of 3 (Build)',
        'Status: In progress',
        '',
        '### Blockers/Concerns',
        '',
        '- [blocker] API is unavailable',
        '- Waiting for a dependency',
        '',
        '## Deferred Items',
        '',
        'None.',
        '',
      ].join('\n'),
    );
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get('gsd-status').handler('', { cwd: root });
    assert.match(sent[0].content, /Plans: Plans 2 \/ 4 complete/);
    assert.match(sent[0].content, /1 blocker/);
    assert.match(sent[0].content, /1 concern/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('clears a pending continuation after dispatch succeeds', async () => {
  const root = gsdProjectRoot();
  const actionPath = path.join(root, '.planning', '.omp-next-action.json');
  try {
    fs.writeFileSync(actionPath, JSON.stringify({ command: '/gsd-status', label: 'Show status' }));
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: { select: async (_title, choices) => choices[0].label },
    };
    await pi.commands.get('gsd-next').handler('', ctx);
    assert.equal(sent[0].customType, 'gsd-native-continuation');
    assert.equal(fs.existsSync(actionPath), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('uses localized copy for detected empty-state and invalid lifecycle input', async () => {
  const root = gsdProjectRoot();
  try {
    fs.writeFileSync(path.join(root, '.planning', 'config.json'), JSON.stringify({ response_language: 'Simplified Chinese' }));
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get('gsd-validate-phase').handler('--text', { cwd: root });
    await pi.commands.get('gsd-new-project').handler('--invalid', { cwd: root });
    assert.match(sent[0].content, /没有可用于 Nyquist 验证/);
    assert.match(sent[1].content, /^用法：/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('blocks phase writes through symlinked planning paths and empty LSP edits', async () => {
  const root = gsdProjectRoot();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-guard-outside-'));
  try {
    fs.symlinkSync(outside, path.join(root, '.planning', 'linked'), 'dir');
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root };
    await pi.commands.get('gsd-execute-phase').handler('1', ctx);
    const symlinkResult = await pi.events.get('tool_call')({
      toolName: 'write',
      input: { path: '.planning/linked/STATE.md' },
    }, ctx);
    assert.equal(symlinkResult.block, true);
    const emptyLspResult = await pi.events.get('tool_call')({
      toolName: 'lsp',
      input: { action: 'code_actions', apply: true },
    }, ctx);
    assert.equal(emptyLspResult.block, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

function hashlineEdit(...targets) {
  return { toolName: 'edit', input: { i: 'edit', input: targets.map((target) => `[${target}#ABCD]\nPUT 1.=1:\n+x`).join('\n') } };
}

test('phase guard blocks only parent-checkout sources outside the planning directory', async () => {
  const root = gsdProjectRoot();
  const otherRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-guard-other-'));
  try {
    fs.mkdirSync(path.join(root, 'src'));
    fs.symlinkSync(path.join(root, 'src'), path.join(otherRepo, 'into-checkout'), 'dir');
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root };
    await pi.commands.get('gsd-execute-phase').handler('1', ctx);
    const write = (input) => ({ toolName: 'write', input });
    const cases = [
      ['settings URL', write({ path: 'cfg://task/isolation.enabled', content: 'true' }), false],
      ['home config', write({ path: '~/.omp/agent/config.yml', content: '' }), false],
      ['other repository', write({ path: path.join(otherRepo, 'x.js'), content: '' }), false],
      ['symlink into the checkout', write({ path: path.join(otherRepo, 'into-checkout', 'x.js'), content: '' }), true],
      ['home-relative path stays outside the checkout', write({ path: '~/x.js', content: '' }), false],
      ['GSD tool device', write({ path: 'xd://gsd_invoke', content: '{"family":"progress"}' }), false],
      ['ast_edit device on a source file', write({ path: 'xd://ast_edit', content: '{"paths":["src/a.ts"]}' }), true],
      ['unknown URL scheme', write({ path: 'ssh://host/src/a.ts', content: '' }), true],
      ['empty path', write({ path: '', content: '' }), true],
      ['missing path', write({ content: '' }), true],
      ['hashline planning edit', hashlineEdit('.planning/STATE.md'), false],
      ['hashline source edit', hashlineEdit('src/main.rs'), true],
      ['hashline mixed edit', hashlineEdit('src/a.rs', '.planning/x.md'), true],
      ['hashline payload without a target', { toolName: 'edit', input: { input: 'PUT 1.=1:\n+x' } }, true],
      ['apply_patch move out of planning', { toolName: 'edit', input: { input: '*** Begin Patch\n*** Update File: .planning/x.md\n*** Move to: src/x.md\n*** End Patch' } }, true],
      ['sloppy planning edit', { toolName: 'edit', input: { input: '*** Edit File: .planning/STATE.md\n*** Find\nold\n*** Replace\nnew' } }, false],
      ['legacy hashline header', { toolName: 'edit', input: { input: '¶src/main.rs#ABCD\nPUT 1.=1:\n+x' } }, true],
      ['hashline move out of planning', { toolName: 'edit', input: { input: '[.planning/x.md#ABCD]\nMV src/x.md' } }, true],
      ['patch-mode rename into source', { toolName: 'edit', input: { path: '.planning/x.md', edits: [{ rename: 'src/x.md' }] } }, true],
    ];
    for (const [label, event, blocked] of cases) {
      const result = await pi.events.get('tool_call')(event, ctx);
      assert.equal(result?.block === true, blocked, label);
    }

    const interactive = mockPi();
    extension(interactive, { runtime: 'omp', runtimeRoot: root });
    await interactive.commands.get('gsd-execute-phase').handler('1 --interactive', ctx);
    for (const [label, event] of cases) {
      const result = await interactive.events.get('tool_call')(event, ctx);
      assert.notEqual(result?.block, true, `interactive: ${label}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(otherRepo, { recursive: true, force: true });
  }
});

// A task tool whose schema follows a live `task.isolation.enabled` value, like OMP's.
function isolationHost({ provenance, value, planMode = false }) {
  const setting = { value, provenance, overrides: 0, cleared: 0 };
  const handle = {
    get: () => setting.value,
    provenance: () => setting.provenance,
    override: (_scope, next) => { setting.value = next; setting.provenance = 'runtime'; setting.overrides += 1; },
    clearOverride: () => { setting.value = value; setting.provenance = provenance; setting.cleared += 1; },
  };
  const taskSchema = () => ({
    type: 'object',
    properties: {
      context: { type: 'string' },
      tasks: { type: 'array', items: { type: 'object', properties: setting.value && !planMode ? { task: {}, isolated: { type: 'boolean' } } : { task: {} } } },
    },
  });
  const pi = mockPi();
  pi.pi.settings = {};
  pi.getAllTools = () => [{ name: 'read', parameters: {} }, { name: 'task', parameters: { toJsonSchema: taskSchema } }];
  const registry = { lookup: (id) => (id === 'task.isolation.enabled' ? handle : undefined) };
  return { pi, registry, setting };
}

for (const commandName of ['gsd-execute-phase', 'gsd:execute-phase']) {
test(`${commandName} refuses to start when OMP will not offer isolated tasks`, async () => {
  const root = gsdProjectRoot();
  try {
    for (const [label, options, reason] of [
      ['explicit false', { provenance: 'global', value: false }, /omp config set task\.isolation\.enabled true/],
      ['protocol host default', { provenance: 'runtime', value: false }, /omp config set task\.isolation\.enabled true/],
      ['plan mode', { provenance: 'global', value: true, planMode: true }, /plan mode/],
    ]) {
      const { pi, registry, setting } = isolationHost(options);
      const sent = [];
      pi.sendMessage = async (message, delivery) => { sent.push({ message, delivery }); };
      extension(pi, { runtime: 'omp', runtimeRoot: root, settingsRegistry: registry });
      const ctx = { cwd: root };
      await pi.commands.get(commandName).handler('1', ctx);
      assert.deepEqual(sent.map(({ message }) => message.customType), ['gsd-execute-isolation-required'], label);
      assert.match(sent[0].message.content, reason, label);
      assert.equal(sent[0].delivery.triggerTurn, false, label);
      assert.equal(setting.overrides, 0, `${label}: configured values are respected`);
      const sourceWrite = await pi.events.get('tool_call')({ toolName: 'write', input: { path: 'src/a.ts' } }, ctx);
      assert.notEqual(sourceWrite?.block, true, `${label}: no guard without a run`);
    }

    const { pi } = isolationHost({ provenance: 'global', value: false });
    const sent = [];
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get(commandName).handler('1 --interactive', { cwd: root });
    assert.equal(sent[0].customType, 'gsd-native-execute-phase', '--interactive needs no isolation');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test(`${commandName} enables isolation for the session only when nothing configures it`, async () => {
  const root = gsdProjectRoot();
  try {
    const { pi, registry, setting } = isolationHost({ provenance: 'default', value: false });
    const sent = [];
    const notices = [];
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root, settingsRegistry: registry });
    const ctx = { cwd: root, ui: { notify: (text) => notices.push(text) } };
    await pi.commands.get(commandName).handler('5.2 --wave 2 --gaps-only', ctx);
    assert.equal(setting.overrides, 1);
    assert.equal(setting.value, true);
    assert.equal(sent[0].customType, 'gsd-native-execute-phase');
    assert.match(notices.join('\n'), /Enabled OMP task isolation for this session/);
    assert.match(sent[0].content, /5\.2 --wave 2 --gaps-only/);
    const sourceWrite = await pi.events.get('tool_call')({
      toolName: 'write', input: { path: 'src/a.ts' },
    }, ctx);
    assert.equal(sourceWrite.block, true, 'the native execution guard is active');

    const planMode = isolationHost({ provenance: 'default', value: false, planMode: true });
    const planSent = [];
    planMode.pi.sendMessage = async (message) => { planSent.push(message); };
    extension(planMode.pi, { runtime: 'omp', runtimeRoot: root, settingsRegistry: planMode.registry });
    await planMode.pi.commands.get(commandName).handler('1', { cwd: root });
    assert.equal(planSent[0].customType, 'gsd-execute-isolation-required');
    assert.equal(planMode.setting.cleared, 1, 'an override that cannot help is withdrawn');
    assert.equal(planMode.setting.value, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
}

test('phase guard releases at agent end when the run never dispatched or its last plan failed', async () => {
  const root = gsdProjectRoot();
  try {
    fs.writeFileSync(path.join(root, '.planning', 'STATE.md'), '---\nstatus: executing\n---\n# State\n');
    const sourceWrite = { toolName: 'write', input: { path: 'src/a.ts' } };
    const assistant = (text) => ({ message: { role: 'assistant', content: [{ type: 'text', text }] } });
    const start = (callId, name) => ({
      type: 'tool_execution_start', toolName: 'task', toolCallId: callId,
      args: { context: 'phase execution', tasks: [{ name, agent: 'gsd-executor', task: 'do work' }] },
    });
    const end = (callId, name) => ({
      type: 'tool_execution_end', toolName: 'task', toolCallId: callId, isError: false,
      result: { content: [], details: { results: [{ id: name, agent: 'gsd-executor', exitCode: 0, output: '' }] } },
    });
    const ctx = { cwd: root };
    const run = async () => {
      const pi = mockPi();
      extension(pi, { runtime: 'omp', runtimeRoot: root });
      await pi.commands.get('gsd-execute-phase').handler('1', ctx);
      const blocked = async () => (await pi.events.get('tool_call')(sourceWrite, ctx))?.block === true;
      return { pi, blocked };
    };

    const stopped = await run();
    await stopped.pi.events.get('turn_end')({}, ctx);
    assert.equal(await stopped.blocked(), true, 'a turn before the first dispatch keeps the guard');
    await stopped.pi.events.get('agent_end')({}, ctx);
    assert.equal(await stopped.blocked(), false, 'a run that never dispatched releases the guard');

    const running = await run();
    await running.pi.events.get('tool_execution_start')(start('call_run', 'Phase1Plan01Executor'), ctx);
    await running.pi.events.get('message_end')(assistant('[checkpoint] phase 1 wave 1/2 plan 01-01 failed (0/2 plans done)'), ctx);
    await running.pi.events.get('agent_end')({}, ctx);
    assert.equal(await running.blocked(), true, 'a native task still running keeps the guard');
    await running.pi.events.get('tool_execution_end')(end('call_run', 'Phase1Plan01Executor'), ctx);
    await running.pi.events.get('agent_end')({}, ctx);
    assert.equal(await running.blocked(), false, 'a failed last plan releases the guard once tasks settle');

    const completed = await run();
    await completed.pi.events.get('tool_execution_start')(start('call_done', 'Phase1Plan01Executor'), ctx);
    await completed.pi.events.get('tool_execution_end')(end('call_done', 'Phase1Plan01Executor'), ctx);
    await completed.pi.events.get('message_end')(assistant('[checkpoint] phase 1 wave 1/2 plan 01-01 complete (1/2 plans done)'), ctx);
    await completed.pi.events.get('agent_end')({}, ctx);
    assert.equal(await completed.blocked(), true, 'an executing run paused after a completed plan keeps the guard');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('execute-phase contract asks for native todo tracking instead of forbidding it', async () => {
  const root = gsdProjectRoot();
  try {
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get('gsd-execute-phase').handler('2 --gaps-only', { cwd: root });
    assert.equal(sent[0].customType, 'gsd-native-execute-phase');
    assert.match(sent[0].content, /before dispatching the first wave, `init` one phase with an item per wave/);
    assert.match(sent[0].content, /`\[checkpoint\]` lines are status records and do not replace `todo`/);
    assert.doesNotMatch(sent[0].content, /Do not invent a separate progress UI/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('keeps a duplicate task name active until every owner settles', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    const ctx = { cwd: root };
    const task = 'Phase1Plan09Executor';
    await pi.events.get('tool_call')(taskSpawnCall('call_a', [task]), ctx);
    await pi.events.get('tool_call')(taskSpawnCall('call_b', [task]), ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 1);
    const result = (callId) => ({
      toolName: 'task', toolCallId: callId, isError: false, content: [],
      details: { results: [{ id: task, agent: 'gsd-executor', exitCode: 0, output: '' }] },
    });
    await pi.events.get('tool_result')(result('call_a'), ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 1);
    await pi.events.get('tool_result')(result('call_b'), ctx);
    assert.equal(extension._internals._nativeTaskActivityCount(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('does not route stale task results from a non-project directory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-stale-recovery-'));
  try {
    fs.mkdirSync(path.join(root, '.planning'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.planning', '.omp-task-results.json'),
      JSON.stringify([{ phase: '01', plan: '01-01', task: 'Phase1Plan01Executor', status: 'failed' }]),
    );
    const sent = [];
    const pi = mockPi();
    pi.sendMessage = async (message) => { sent.push(message); };
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.commands.get('gsd-next').handler('', { cwd: root });
    assert.equal(sent[0].customType, 'gsd-start-project');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ignores non-GSD entries in native task progress snapshots', async () => {
  const root = gsdProjectRoot();
  try {
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot: root });
    await pi.events.get('tool_result')({
      toolName: 'task',
      details: { progress: [{ id: 'foreign-task', agent: 'worker', status: 'running' }] },
      content: [],
    }, { cwd: root });
    assert.equal(extension._internals._nativeTaskActivityCount(root), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function updateCheckFixture({ manifestVersion, env = {}, latest = async () => '1.2.0', cache, rootName = 'agent' } = {}) {
  const project = gsdProjectRoot();
  const runtimeParent = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-update-runtime-'));
  const runtimeRoot = path.join(runtimeParent, rootName);
  fs.mkdirSync(runtimeRoot);
  const cacheFile = path.join(runtimeRoot, 'cache', 'update-check.json');
  if (manifestVersion) fs.writeFileSync(path.join(runtimeRoot, '.gsd-for-omp-manifest.json'), JSON.stringify({ version: manifestVersion }));
  if (cache) {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
  }
  const lookups = [];
  const notices = [];
  const statuses = [];
  const ctx = {
    cwd: project,
    hasUI: true,
    ui: {
      notify(message, level) { notices.push([message, level]); },
      setWidget() {},
      setStatus(_key, text) { statuses.push(text); },
      setWorkingMessage() {},
    },
  };
  function start() {
    const pi = mockPi();
    extension(pi, {
      runtime: 'omp',
      runtimeRoot,
      updateCheck: {
        env,
        cacheFile,
        currentVersion: '1.1.1',
        now: () => 10_000_000_000,
        latestVersion: (options) => { lookups.push(options); return latest(options); },
      },
    });
    return pi;
  }
  async function sessionStart(pi) {
    await pi.events.get('session_start')({}, ctx);
    await extension._internals._pendingUpdateCheck();
  }
  const updateNotices = () => notices.filter(([message]) => message.includes('gsd-for-omp'));
  const cleanup = () => {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(runtimeParent, { recursive: true, force: true });
  };
  return { project, runtimeRoot, cacheFile, lookups, statuses, start, sessionStart, updateNotices, cleanup };
}

test('notifies once per session and marks the footer when a newer gsd-for-omp is published', async () => {
  const fixture = updateCheckFixture({ manifestVersion: '1.1.1' });
  try {
    const pi = fixture.start();
    await fixture.sessionStart(pi);
    await fixture.sessionStart(pi);
    assert.equal(fixture.lookups.length, 1);
    assert.deepEqual(fixture.updateNotices(), [[
      `gsd-for-omp 1.2.0 is available (installed 1.1.1). Run \`gsd-for-omp update --root ${fixture.runtimeRoot}\` in a terminal, then restart OMP.`,
      'info',
    ]]);
    assert.match(fixture.statuses.at(-1), / · ⬆ 1\.2\.0$/);
    assert.deepEqual(JSON.parse(fs.readFileSync(fixture.cacheFile, 'utf8')), { checkedAt: 10_000_000_000, latest: '1.2.0', ok: true });

    // A later OMP launch reuses the fresh cache instead of querying npm again.
    const next = fixture.start();
    await fixture.sessionStart(next);
    assert.equal(fixture.lookups.length, 1);
    assert.equal(fixture.updateNotices().length, 2);
  } finally {
    fixture.cleanup();
  }
});

test('refreshes a stale update cache and stays silent when the installed version is current', async () => {
  const fixture = updateCheckFixture({
    manifestVersion: '1.1.1',
    latest: async () => '1.1.1',
    cache: { checkedAt: 10_000_000_000 - 25 * 60 * 60 * 1000, latest: '1.1.0', ok: true },
  });
  try {
    await fixture.sessionStart(fixture.start());
    assert.equal(fixture.lookups.length, 1);
    assert.deepEqual(fixture.updateNotices(), []);
    assert.doesNotMatch(fixture.statuses.at(-1), /⬆/);
    assert.equal(JSON.parse(fs.readFileSync(fixture.cacheFile, 'utf8')).latest, '1.1.1');
  } finally {
    fixture.cleanup();
  }
});

test('asks for a reinstall when the OMP projection is older than the installed package', async () => {
  const fixture = updateCheckFixture({ manifestVersion: '1.1.0', latest: async () => '1.1.1', rootName: "work's omp root" });
  try {
    fs.writeFileSync(path.join(fixture.project, '.planning', 'config.json'), JSON.stringify({ response_language: 'zh-CN' }));
    await fixture.sessionStart(fixture.start());
    assert.deepEqual(fixture.updateNotices(), [[
      `已安装 gsd-for-omp 1.1.1，但 OMP 文件仍由 1.1.0 生成。请在终端运行 \`gsd-for-omp install --root '${path.dirname(fixture.runtimeRoot)}/work'\\''s omp root'\`，然后重启 OMP。`,
      'info',
    ]]);
    assert.match(fixture.statuses.at(-1), /⬆ 需重新安装$/);
  } finally {
    fixture.cleanup();
  }
});

test('suggests an update command that targets a custom runtime root with spaces and quotes', async () => {
  const fixture = updateCheckFixture({ manifestVersion: '1.1.1', rootName: `OMP "work" profile's agent` });
  try {
    await fixture.sessionStart(fixture.start());
    const [[message]] = fixture.updateNotices();
    const command = /`(gsd-for-omp [^`]+)`/.exec(message)[1];
    // Let a real POSIX shell split the suggested command line.
    const words = spawnSync('sh', ['-c', `printf '%s\\n' ${command.replace(/^gsd-for-omp /, '')}`], { encoding: 'utf8' }).stdout;
    assert.deepEqual(words.split('\n').slice(0, -1), ['update', '--root', fixture.runtimeRoot]);
  } finally {
    fixture.cleanup();
  }
});

test('backs off after a failed registry lookup without notifying', async () => {
  const fixture = updateCheckFixture({ manifestVersion: '1.1.1', latest: async () => { throw new Error('offline'); } });
  try {
    await fixture.sessionStart(fixture.start());
    assert.deepEqual(JSON.parse(fs.readFileSync(fixture.cacheFile, 'utf8')), { checkedAt: 10_000_000_000, latest: null, ok: false });
    await fixture.sessionStart(fixture.start());
    assert.equal(fixture.lookups.length, 1);
    assert.deepEqual(fixture.updateNotices(), []);
  } finally {
    fixture.cleanup();
  }
});

test('skips the update check when opted out, in CI, or outside a GSD project', async () => {
  for (const env of [{ GSD_FOR_OMP_NO_UPDATE_CHECK: '1' }, { NO_UPDATE_NOTIFIER: '1' }, { CI: 'true' }]) {
    const fixture = updateCheckFixture({ env });
    try {
      await fixture.sessionStart(fixture.start());
      assert.equal(fixture.lookups.length, 0, JSON.stringify(env));
      assert.equal(fs.existsSync(fixture.cacheFile), false);
    } finally {
      fixture.cleanup();
    }
  }
  const fixture = updateCheckFixture();
  try {
    fs.rmSync(path.join(fixture.project, '.planning'), { recursive: true, force: true });
    await fixture.sessionStart(fixture.start());
    assert.equal(fixture.lookups.length, 0);
    assert.deepEqual(fixture.updateNotices(), []);
  } finally {
    fixture.cleanup();
  }
});

test('cancels a pending update lookup on session shutdown', async () => {
  let release;
  const fixture = updateCheckFixture({
    latest: ({ signal }) => new Promise((resolve) => {
      release = resolve;
      signal.addEventListener('abort', () => resolve(null), { once: true });
    }),
  });
  try {
    const pi = fixture.start();
    await pi.events.get('session_start')({}, { cwd: fixture.project, hasUI: true, ui: { notify() {}, setWidget() {}, setStatus() {}, setWorkingMessage() {} } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(typeof release, 'function');
    await pi.events.get('session_shutdown')({}, { cwd: fixture.project });
    assert.equal(fixture.lookups[0].signal.aborted, true);
    await extension._internals._pendingUpdateCheck();
    assert.equal(fs.existsSync(fixture.cacheFile), false);
  } finally {
    fixture.cleanup();
  }
});

test('restores the remembered project language after the config loses it', async () => {
  const project = gsdProjectRoot();
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-for-omp-language-runtime-'));
  const configPath = path.join(project, '.planning', 'config.json');
  const readConfig = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  async function sessionStart(answers) {
    const asked = [];
    const notices = [];
    const pi = mockPi();
    extension(pi, { runtime: 'omp', runtimeRoot });
    const ctx = {
      cwd: project,
      hasUI: true,
      ui: {
        select: async (title) => { asked.push(title); return answers.shift(); },
        notify(message) { notices.push(message); },
        setWidget() {},
        setStatus() {},
      },
    };
    await pi.events.get('session_start')({}, ctx);
    for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    return { asked, notices };
  }
  try {
    fs.writeFileSync(configPath, JSON.stringify({ mode: 'yolo' }));
    const first = await sessionStart(['简体中文', '终端文本式']);
    assert.equal(first.asked.length, 2);
    assert.deepEqual(readConfig(), { mode: 'yolo', response_language: 'Simplified Chinese', workflow: { text_mode: true } });

    // A git checkout or pull resets the uncommitted config edit.
    fs.writeFileSync(configPath, JSON.stringify({ mode: 'yolo' }));
    const restored = await sessionStart([]);
    assert.deepEqual(restored.asked, []);
    assert.deepEqual(readConfig(), { mode: 'yolo', response_language: 'Simplified Chinese', workflow: { text_mode: true } });
    assert.deepEqual(restored.notices, ['已恢复 GSD 界面语言：Simplified Chinese']);

    // A language changed in the config is remembered; an explicit text_mode in the config wins.
    fs.writeFileSync(configPath, JSON.stringify({ mode: 'yolo', response_language: 'English', workflow: { text_mode: true } }));
    assert.deepEqual((await sessionStart([])).asked, []);
    fs.writeFileSync(configPath, JSON.stringify({ mode: 'yolo', workflow: { text_mode: false } }));
    const changed = await sessionStart([]);
    assert.deepEqual(changed.asked, []);
    assert.deepEqual(readConfig(), { mode: 'yolo', response_language: 'English', workflow: { text_mode: false } });
    assert.deepEqual(changed.notices, ['Restored GSD language: English']);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
  }
});
