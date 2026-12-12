import { describe, expect, it } from 'vitest';
import { createAIChat } from '../src/renderer/aiChat.js';

function createClassList(initial = []) {
  const values = new Set(initial);
  return {
    add: (...names) => names.forEach(name => values.add(name)),
    remove: (...names) => names.forEach(name => values.delete(name)),
    contains: name => values.has(name),
    toggle(name, force) {
      const enabled = force === undefined ? !values.has(name) : force;
      if (enabled) values.add(name); else values.delete(name);
      return enabled;
    },
  };
}

function createElement(initialClasses = []) {
  const attributes = new Map();
  const arrow = { classList: createClassList() };
  let html = '';
  const listeners = {};
  return {
    classList: createClassList(initialClasses),
    dataset: {},
    disabled: false,
    scrollTop: 0,
    textContent: '',
    value: '',
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; },
    get innerText() { return html.replace(/<[^>]+>/g, ''); },
    addEventListener(name, callback) { listeners[name] = callback; },
    click() { listeners.click?.(); },
    appendChild() {},
    querySelector(selector) { return selector === '.debug-arrow' ? arrow : null; },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    removeAttribute(name) { attributes.delete(name); },
  };
}

function createElements() {
  return {
    aiQuestion: createElement(),
    aiResponse: createElement(),
    aiCitations: createElement(),
    triggerAIBtn: createElement(),
    interviewerResponse: createElement(),
    jdInput: createElement(),
    recommendQuestionsBtn: createElement(),
    evaluateAnswerBtn: createElement(),
    ragDebugPanel: createElement(['hidden']),
    ragDebugToggle: createElement(),
    ragDebugContent: createElement(['hidden']),
    answerEvidence: createElement(['hidden']),
    answerEvidenceLabel: createElement(),
    agentPanel: createElement(),
    agentSteps: createElement(),
    agentContent: createElement(),
    pdfStatus: createElement(),
  };
}

describe('AI answer presentation', () => {
  it('shows each stream chunk before the final markdown answer', async () => {
    const callbacks = {};
    let finishCompletion;
    const completion = new Promise(resolve => { finishCompletion = resolve; });
    const electronAPI = {
      aiCompletion: () => completion,
      onAIStream: callback => { callbacks.stream = callback; },
      onAIStreamEnd: callback => { callbacks.streamEnd = callback; },
      onAIQuestion: callback => { callbacks.question = callback; },
      onAIProgress: callback => { callbacks.progress = callback; },
      onRAGDebug: callback => { callbacks.ragDebug = callback; },
      onPDFAgentStream: callback => { callbacks.pdfAgent = callback; },
    };
    const elements = createElements();
    const history = [];
    const aiChat = createAIChat({
      elements,
      electronAPI,
      getSelectedText: () => '为什么 React 需要 key？',
      getCurrentMode: () => 'candidate',
      getActivePosition: () => '前端',
      addToHistory: (question, answer) => history.push({ question, answer }),
    });

    const request = aiChat.requestAICompletion('为什么 React 需要 key？');
    callbacks.question('为什么 React 需要 key？');
    callbacks.stream('第一句。');
    expect(elements.aiResponse.innerHTML).toContain('第一句。');
    callbacks.stream('第二句。');
    expect(elements.aiResponse.innerHTML).toContain('第一句。第二句。');
    expect(elements.aiResponse.classList.contains('loading')).toBe(true);

    callbacks.streamEnd({ citations: [] });

    expect(elements.aiResponse.innerHTML).toContain('第一句。第二句。');
    expect(elements.aiResponse.classList.contains('loading')).toBe(false);
    expect(elements.aiResponse.scrollTop).toBe(0);
    expect(history[0].answer).toContain('第一句。第二句。');

    callbacks.stream('迟到片段');
    expect(elements.aiResponse.innerHTML).toContain('第一句。第二句。');
    expect(elements.aiResponse.innerHTML).not.toContain('迟到片段');

    finishCompletion({ success: true });
    await request;
  });
});


it('preserves the previous answer and its question until a new answer completes', async () => {
  const callbacks = {};
  let finish;
  const elements = createElements();
  elements.candidateProgress = createElement();
  elements.aiResponse.innerHTML = '<p>旧回答</p>';
  elements.aiQuestion.textContent = '旧问题';
  const api = {
    aiCompletion: () => new Promise(resolve => { finish = resolve; }),
    onAIStream: fn => { callbacks.stream = fn; },
    onAIStreamEnd: fn => { callbacks.end = fn; },
    onAIQuestion: fn => { callbacks.question = fn; },
    onAIProgress() {}, onRAGDebug() {}, onPDFAgentStream() {},
  };
  const chat = createAIChat({ elements, electronAPI: api, getSelectedText: () => '新问题', getCurrentMode: () => 'candidate', getActivePosition: () => '', addToHistory() {} });
  const request = chat.requestAICompletion('新问题');
  callbacks.question('新问题'); callbacks.stream('新回答');
  expect(elements.aiResponse.innerHTML).toContain('旧回答');
  expect(elements.candidateProgress.textContent).toContain('新回答');
  expect(elements.aiQuestion.textContent).toBe('旧问题');
  callbacks.end({ citations: [] });
  expect(elements.aiResponse.innerHTML).toContain('新回答');
  expect(elements.aiQuestion.textContent).toBe('新问题');
  finish({success:true}); await request;
});

it('does not replace a history answer until the user accepts the completed response', async () => {
  const callbacks = {};
  let finish;
  const elements = createElements();
  elements.acceptAnswerBtn = createElement(['hidden']);
  elements.aiResponse.innerHTML = '<p>历史回答</p>';
  elements.aiResponse.dataset.history = 'true';
  elements.aiQuestion.textContent = '历史问题';
  const api = {
    aiCompletion: () => new Promise(resolve => { finish = resolve; }),
    onAIStream: fn => { callbacks.stream = fn; },
    onAIStreamEnd: fn => { callbacks.end = fn; },
    onAIQuestion: fn => { callbacks.question = fn; },
    onAIProgress() {}, onRAGDebug() {}, onPDFAgentStream() {},
  };
  const chat = createAIChat({ elements, electronAPI: api, getSelectedText: () => '新问题', getCurrentMode: () => 'candidate', getActivePosition: () => '', addToHistory() {} });
  const request = chat.requestAICompletion('新问题');
  callbacks.stream('新回答'); callbacks.end({ citations: [] });
  expect(elements.aiResponse.innerHTML).toContain('历史回答');
  expect(elements.acceptAnswerBtn.classList.contains('hidden')).toBe(false);
  elements.acceptAnswerBtn.click();
  expect(elements.aiResponse.innerHTML).toContain('新回答');
  expect(elements.aiQuestion.textContent).toBe('新问题');
  expect(elements.aiResponse.dataset.history).toBeUndefined();
  finish({success:true}); await request;
});

it('keeps model markup as text and preserves usable web references', async () => {
  const { renderMarkdown } = await import('../src/renderer/markup.js');
  const html = renderMarkdown('**重点** <custom-example>示例</custom-example> [资料](https://example.org/doc)');
  expect(html).toContain('<strong>重点</strong>');
  expect(html).toContain('&lt;custom-example&gt;');
  expect(html).toContain('href="https://example.org/doc"');
  expect(renderMarkdown('[本地路径](file:///notes)')).not.toContain('href=');
});
