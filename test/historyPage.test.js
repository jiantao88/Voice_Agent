import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettings } from '../src/renderer/settings.js';
import { initWorkspace } from '../src/renderer/workspace.js';

function element() {
  const classes = new Set();
  const listeners = {};
  return {
    children: [], dataset: {}, textContent: '', value: '', innerText: '', checked: true,
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      contains: name => classes.has(name),
      toggle(name, force = !classes.has(name)) { force ? classes.add(name) : classes.delete(name); return force; },
    },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
    click() { listeners.click?.forEach(fn => fn({ target: this })); this.onclick?.(); },
    focus: vi.fn(),
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); },
    querySelector: () => null,
    selectedOptions: [{ textContent: '面试辅助' }],
    set innerHTML(value) { this.children = []; this.html = value; },
    get innerHTML() { return this.html || ''; },
  };
}
function setup() {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  const elements = new Proxy({}, { get: (_, id) => get(id) });
  const events = {};
  vi.stubGlobal('document', { body: { dataset: {} }, getElementById: get, createElement: element, addEventListener: (name, fn) => { events[name] = fn; } });
  const storage = new Map();
  vi.stubGlobal('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) });
  vi.stubGlobal('MutationObserver', class { observe() {} });
  vi.useFakeTimers();
  return { elements, get, events };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('independent history page', () => {
  it('reads a saved answer without changing the live answer, including after a new answer arrives', () => {
    const { elements } = setup();
    const settings = createSettings({ elements, electronAPI: { onModelDownloadProgress() {}, onPDFStatus() {} } });
    elements.aiQuestion.textContent = '当前问题';
    elements.aiResponse.textContent = '当前回答';
    settings.addToHistory('历史问题', '历史回答\n第二段');
    elements.historyList.children[0].click();
    expect(elements.historyQuestion.textContent).toBe('历史问题');
    expect(elements.historyAnswer.textContent).toBe('历史回答\n第二段');
    settings.addToHistory('新问题', '新回答');
    expect(elements.historyAnswer.textContent).toBe('历史回答\n第二段');
    expect(elements.aiQuestion.textContent).toBe('当前问题');
    expect(elements.aiResponse.textContent).toBe('当前回答');
    elements.clearHistoryBtn.click();
    expect(elements.historyQuestion.textContent).toBe('选择一条对话');
    expect(elements.aiResponse.textContent).toBe('当前回答');
  });

  it('navigates history, knowledge and live pages without starting recording or generating answers', () => {
    const { elements, get, events } = setup();
    const recorder = { isRecording: true, isPaused: false, togglePause: vi.fn() };
    const aiChat = { requestAICompletion: vi.fn() };
    initWorkspace({ elements, electronAPI: { publishWorkspace() {}, onWorkspaceAction() {} }, recorder, aiChat });
    get('navHistory').click();
    expect(document.body.dataset.page).toBe('history');
    expect(get('historyPage').classList.contains('hidden')).toBe(false);
    expect(get('navHistory').attributes['aria-current']).toBe('page');
    get('historyBackBtn').click();
    expect(document.body.dataset.page).toBe('live');
    expect(get('historyPage').classList.contains('hidden')).toBe(true);
    get('navKnowledge').click();
    expect(document.body.dataset.page).toBe('knowledge');
    get('navHistory').click();
    events.keydown({ key: 'Escape' });
    expect(document.body.dataset.page).toBe('live');
    expect(recorder.isRecording).toBe(true);
    expect(recorder.togglePause).not.toHaveBeenCalled();
    expect(aiChat.requestAICompletion).not.toHaveBeenCalled();
  });
});
