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
    addEventListener() {},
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
  it('buffers stream chunks and reveals the complete answer once', async () => {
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
    callbacks.stream('第二句。');

    expect(elements.aiResponse.innerHTML).toBe('');
    expect(elements.aiResponse.classList.contains('loading')).toBe(true);

    callbacks.streamEnd({ citations: [] });

    expect(elements.aiResponse.innerHTML).toContain('第一句。第二句。');
    expect(elements.aiResponse.classList.contains('loading')).toBe(false);
    expect(elements.aiResponse.scrollTop).toBe(0);
    expect(history[0].answer).toContain('第一句。第二句。');

    finishCompletion({ success: true });
    await request;
  });
});
