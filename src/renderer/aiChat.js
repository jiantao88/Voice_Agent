import { escapeHTML, renderMarkdown } from './markup.js';

function pct(value) {
  return `${Math.round((value || 0) * 100)}%`;
}

function ms(value) {
  return `${Math.round(value || 0)}ms`;
}

function labelMatchSources(sources = []) {
  const hasFts = sources.includes('fts');
  const hasVec = sources.includes('vec');
  if (hasFts && hasVec) return 'FTS + 向量';
  if (hasFts) return 'FTS';
  if (hasVec) return '向量';
  return '无';
}

function hitLabel(metrics) {
  if (!metrics?.isHit) return '未命中';
  return metrics.isStrongHit ? '强命中' : '弱命中';
}

function latencyWidth(value, max) {
  if (!value || !max) return 0;
  return Math.max(3, Math.min(100, Math.round((value / max) * 100)));
}

function latencyRow({ label, value, detail, skipped }, max) {
  const width = latencyWidth(value, max);
  const valueLabel = skipped ? '已跳过' : ms(value);
  const detailHTML = detail ? `<span class="rag-latency-detail">${escapeHTML(detail)}</span>` : '';
  const numericValue = Number(value || 0);
  const severity = !skipped && numericValue >= 5000
    ? ' critical'
    : (!skipped && numericValue >= 2000 ? ' slow' : '');
  return `
    <div class="rag-latency-row${skipped ? ' skipped' : ''}${severity}">
      <div class="rag-latency-label">${label}${detailHTML}</div>
      <div class="rag-latency-track"><div class="rag-latency-fill" style="width:${skipped ? 0 : width}%"></div></div>
      <strong class="rag-latency-value">${valueLabel}</strong>
    </div>
  `;
}

function buildLatencyWaterfallHTML(trace = {}) {
  const timings = trace.timings || {};
  const metrics = trace.knowledgeMetrics || {};
  const knowledgeTimings = metrics.timings || {};
  const llm = trace.llmMetrics || {};
  const webSearchSkipDetail = trace.webSearchSkipReason === 'disabled'
    ? '已关闭，模型直接回答'
    : (trace.webSearchSkipped ? '强命中跳过' : '');
  const cursorRows = llm.provider === 'cursor-cloud-agent'
    ? [
      ...(Number(llm.queueWait) > 0
        ? [{ label: 'Cursor 请求排队', value: llm.queueWait }]
        : []),
      { label: 'Cursor 创建 Run', value: llm.runCreate },
      { label: 'Cursor 等待响应流', value: llm.streamConnect },
      { label: '响应流建立后首字', value: llm.modelWait },
    ]
    : [];
  const rows = [
    { label: '问题提取', value: timings.questionExtraction },
    {
      label: 'Embedding',
      value: knowledgeTimings.embedding,
      detail: metrics.embeddingSkipped
        ? '无文档向量，已跳过'
        : (metrics.embeddingCacheHit ? '缓存命中' : '实时生成'),
    },
    { label: 'FTS5', value: knowledgeTimings.fts },
    { label: '向量检索', value: knowledgeTimings.vector },
    { label: '结果合并', value: knowledgeTimings.merge },
    {
      label: 'Web 搜索',
      value: timings.webSearch,
      skipped: trace.webSearchSkipped,
      detail: webSearchSkipDetail,
    },
    { label: 'RAG 总计', value: timings.total },
    ...cursorRows,
    { label: 'LLM 首 token', value: llm.firstToken },
    { label: 'LLM 总耗时', value: llm.total, detail: llm.model || '' },
  ].filter(row => row.skipped || Number.isFinite(Number(row.value)));

  if (rows.length === 0) return '';
  const max = Math.max(...rows.map(row => Number(row.value || 0)), 1);

  return `
    <div class="rag-latency-waterfall">
      <div class="rag-metric-heading">耗时瀑布</div>
      ${rows.map(row => latencyRow(row, max)).join('')}
    </div>
  `;
}

export function buildRAGMetricsSummaryHTML(trace = {}) {
  const metrics = trace.knowledgeMetrics;
  const summary = trace.knowledgeMetricsSummary;
  const waterfallHTML = buildLatencyWaterfallHTML(trace);
  if (!metrics && !summary && !waterfallHTML) return '';

  const topScore = metrics?.topScore ? pct(metrics.topScore) : '0%';
  const sourceLabel = labelMatchSources(metrics?.topMatchSources || []);
  const cacheLabel = metrics?.embeddingSkipped
    ? '无文档向量，已跳过'
    : (metrics?.embeddingCacheHit ? '命中' : '未命中');
  const webLabel = trace.webSearchSkipReason === 'disabled'
    ? '已关闭'
    : (trace.webSearchSkipped ? '强命中跳过' : ms(trace.timings?.webSearch));

  return `
    <div class="rag-metrics-card">
      <div class="rag-metrics-title">知识库命中概览</div>
      <div class="rag-metrics-grid">
        <div class="rag-metric-block">
          <div class="rag-metric-heading">本次检索</div>
          <div class="rag-metric-row"><span>命中状态</span><strong>${hitLabel(metrics)}</strong></div>
          <div class="rag-metric-row"><span>Top 分数</span><strong>${topScore}</strong></div>
          <div class="rag-metric-row"><span>命中来源</span><strong>${sourceLabel}</strong></div>
          <div class="rag-metric-row"><span>返回结果</span><strong>${escapeHTML(metrics?.resultCount || 0)} 条</strong></div>
          <div class="rag-metric-row"><span>总耗时</span><strong>${ms(metrics?.timings?.total)}</strong></div>
          <div class="rag-metric-row"><span>Embedding 缓存</span><strong>${cacheLabel}</strong></div>
          <div class="rag-metric-row"><span>Web 搜索</span><strong>${webLabel}</strong></div>
        </div>
        <div class="rag-metric-block">
          <div class="rag-metric-heading">今日统计</div>
          <div class="rag-metric-row"><span>检索次数</span><strong>${escapeHTML(summary?.searchCount || 0)}</strong></div>
          <div class="rag-metric-row"><span>知识库</span><strong>命中率 ${pct(summary?.hitRate)}</strong></div>
          <div class="rag-metric-row"><span>强命中率</span><strong>${pct(summary?.strongHitRate)}</strong></div>
          <div class="rag-metric-row"><span>缓存命中率</span><strong>${pct(summary?.embeddingCacheHitRate)}</strong></div>
          <div class="rag-metric-row"><span>平均耗时</span><strong>${ms(summary?.avgLatencyMs)}</strong></div>
          <div class="rag-metric-row"><span>延迟分位</span><strong>P95 ${ms(summary?.p95LatencyMs)}</strong></div>
        </div>
      </div>
      ${waterfallHTML}
    </div>
  `;
}

export function createAIChat({ elements, electronAPI, getSelectedText, getCurrentMode, getActivePosition, addToHistory, onRequest }) {
  const { aiQuestion, aiResponse, aiCitations, triggerAIBtn, interviewerResponse, jdInput,
    recommendQuestionsBtn, evaluateAnswerBtn, ragDebugPanel, ragDebugToggle, ragDebugContent,
    answerEvidence, answerEvidenceLabel, agentPanel, agentSteps, agentContent, pdfStatus } = elements;

  let isAIProcessing = false;
  let aiStreamText = '';
  let agentKnowledgeText = {};
  let activeResponseTarget = aiResponse;
  let processingStartedAt = 0;
  let loadingStage = '正在检索知识并等待 AI 响应';
  let loadingTimer = null;
  let pendingQuestion = '';
  let pendingPresentation = null;
  let streamIntoAnswer = false;
  elements.acceptAnswerBtn?.addEventListener('click', () => pendingPresentation?.());

  function updateLoadingMessage() {
    if (!isAIProcessing || !activeResponseTarget) return;
    const elapsedSeconds = Math.max(0, (Date.now() - processingStartedAt) / 1000);
    const preview = !streamIntoAnswer && aiStreamText
      ? `：${aiStreamText.replace(/\s+/g, ' ').slice(0, 80)}`
      : '';
    const message = `${pendingQuestion && pendingQuestion !== aiQuestion.textContent ? `下一问题：${pendingQuestion} · ` : ''}${loadingStage}${preview}（已等待 ${Math.floor(elapsedSeconds)}s）`;
    if (activeResponseTarget.dataset.loadingMessage === message) return;
    activeResponseTarget.dataset.loadingMessage = message;
    const progress = activeResponseTarget === aiResponse ? elements.candidateProgress : elements.interviewerProgress;
    if (progress) progress.textContent = message;
  }

  function setLoadingStage(message) {
    loadingStage = message || '正在检索知识并等待 AI 响应';
    updateLoadingMessage();
  }

  function clearEmptyState(target) {
    const empty = target.querySelector('.empty-state, .placeholder-text');
    if (empty) target.innerHTML = '';
  }

  function appendInlineError(target, message) {
    const error = document.createElement('div');
    error.className = 'inline-error';
    error.textContent = `错误：${message || '请求失败，请稍后重试'}`;
    target.appendChild(error);
  }

  function beginAIProcessing(target) {
    isAIProcessing = true;
    activeResponseTarget = target;
    triggerAIBtn.disabled = true;
    recommendQuestionsBtn.disabled = true;
    evaluateAnswerBtn.disabled = true;
    clearEmptyState(target);
    streamIntoAnswer = target.dataset.history !== 'true' && !target.innerText.trim();
    target.classList.add('loading');
    target.setAttribute('aria-busy', 'true');
    processingStartedAt = Date.now();
    setLoadingStage('正在准备 AI 请求');
    clearInterval(loadingTimer);
    loadingTimer = setInterval(updateLoadingMessage, 250);
    aiStreamText = '';
  }

  function resetAIProcessing() {
    isAIProcessing = false;
    streamIntoAnswer = false;
    triggerAIBtn.disabled = false;
    recommendQuestionsBtn.disabled = false;
    evaluateAnswerBtn.disabled = false;
    aiResponse.classList.remove('loading');
    interviewerResponse.classList.remove('loading');
    aiResponse.setAttribute('aria-busy', 'false');
    interviewerResponse.setAttribute('aria-busy', 'false');
    clearInterval(loadingTimer);
    loadingTimer = null;
    if (elements.candidateProgress) elements.candidateProgress.textContent = '';
    if (elements.interviewerProgress) elements.interviewerProgress.textContent = '';
    delete aiResponse.dataset.loadingMessage;
    delete interviewerResponse.dataset.loadingMessage;
  }

  async function invokeAICompletion(target, ...args) {
    try {
      const result = await electronAPI.aiCompletion(...args);
      if (result?.success === false) {
        clearEmptyState(target);
        appendInlineError(target, result.error);
        console.error('[AI] Completion failed:', result.error);
      }
    } catch (error) {
      clearEmptyState(target);
      appendInlineError(target, error.message);
      console.error('[AI] Completion IPC failed:', error);
    } finally {
      resetAIProcessing();
    }
  }

  triggerAIBtn.addEventListener('click', () => {
    const text = getSelectedText();
    if (text.trim()) (onRequest || requestAICompletion)(text);
    else elements.codingPanel?.querySelector('textarea')?.focus();
  });

  recommendQuestionsBtn.addEventListener('click', async () => {
    if (isAIProcessing) return;
    beginAIProcessing(interviewerResponse);
    const resume = getSelectedText() || '';
    await invokeAICompletion(
      interviewerResponse,
      jdInput.value || '通用技术面试',
      'interviewer-recommend',
      resume,
    );
  });

  evaluateAnswerBtn.addEventListener('click', () => {
    const text = getSelectedText();
    if (text.trim()) requestAICompletion(text);
  });

  async function requestAICompletion(text, instruction = '') {
    if (isAIProcessing || !text.trim()) return;
    pendingPresentation = null;
    elements.acceptAnswerBtn?.classList.add('hidden');
    pendingQuestion = text;
    const target = getCurrentMode() === 'candidate' ? aiResponse : interviewerResponse;
    beginAIProcessing(target);
    if (!aiResponse.innerText.trim()) { aiQuestion.textContent = text; aiQuestion.classList.add('visible'); }
    aiCitations.innerHTML = '';
    answerEvidence?.classList.add('hidden');
    answerEvidence?.removeAttribute('open');
    if (answerEvidenceLabel) answerEvidenceLabel.textContent = '回答依据';
    ragDebugPanel.classList.add('hidden');
    ragDebugContent.innerHTML = '';
    ragDebugContent.classList.add('hidden');
    ragDebugToggle.setAttribute('aria-expanded', 'false');
    ragDebugToggle.querySelector('.debug-arrow')?.classList.remove('open');

    const mode = getCurrentMode() === 'candidate' ? 'copilot' : 'interviewer-evaluate';
    const background = getCurrentMode() === 'interviewer' ? jdInput.value : instruction;
    const position = getActivePosition();
    await invokeAICompletion(target, text, mode, background, position, elements.sceneSelect?.value || 'interview');
  }

  // --- IPC listeners ---
  electronAPI.onAIStream((chunk) => {
    if (!isAIProcessing) return;
    aiStreamText += chunk;
    setLoadingStage('正在组织口语回答');
    if (streamIntoAnswer && activeResponseTarget?.dataset.history !== 'true') {
      activeResponseTarget.innerHTML = escapeHTML(aiStreamText).replaceAll('\n', '<br>');
    }
  });

  electronAPI.onAIQuestion((question) => {
    pendingQuestion = question;
    if (!aiResponse.innerText.trim()) { aiQuestion.textContent = question; aiQuestion.classList.add('visible'); }
  });

  electronAPI.onAIProgress((progress) => {
    if (!isAIProcessing) return;
    setLoadingStage(progress?.stage === 'rag' ? '正在查找相关材料' : '正在组织回答');
  });

  electronAPI.onAIStreamEnd((data = {}) => {
    const target = activeResponseTarget;
    const answer = aiStreamText;
    const question = pendingQuestion || aiQuestion.textContent || getSelectedText();
    resetAIProcessing();
    if (data.error) { appendInlineError(target, data.error); return; }
    if (!answer.trim()) return;
    addToHistory(question, answer);
    const present = () => {
      target.innerHTML = renderMarkdown(answer);
      target.scrollTop = 0;
      delete target.dataset.history;
      aiQuestion.textContent = question;
      aiQuestion.classList.add('visible');
      if (data.citations?.length) renderCitations(data.citations);
      if (target === aiResponse && (data.citations?.length || ragDebugContent.innerHTML.trim())) {
        answerEvidence?.classList.remove('hidden');
        if (answerEvidenceLabel) answerEvidenceLabel.textContent = data.citations?.length ? `回答依据 · ${data.citations.length} 条` : '回答依据';
      }
      elements.acceptAnswerBtn?.classList.add('hidden');
      pendingPresentation = null;
      if (elements.candidateProgress) elements.candidateProgress.textContent = '';
      if (elements.interviewerProgress) elements.interviewerProgress.textContent = '';
      target.dispatchEvent?.(new CustomEvent('answer-presented', { detail: data }));
    };
    const selection = globalThis.getSelection?.();
    const reading = target.dataset.history === 'true' || target.scrollTop > 24 || target.classList.contains('answer-expanded') || (selection && !selection.isCollapsed && target.contains?.(selection.anchorNode));
    if (reading && elements.acceptAnswerBtn) {
      pendingPresentation = present;
      elements.acceptAnswerBtn.classList.remove('hidden');
      const progress = target === aiResponse ? elements.candidateProgress : elements.interviewerProgress;
      if (progress) progress.textContent = answer;
    } else present();
  });

  electronAPI.onRAGDebug((trace) => {
    ragDebugPanel.classList.remove('hidden');
    renderRAGDebug(trace);
    ragDebugContent.classList.add('hidden');
    ragDebugToggle.setAttribute('aria-expanded', 'false');
    ragDebugToggle.querySelector('.debug-arrow')?.classList.remove('open');
  });

  ragDebugToggle.addEventListener('click', () => {
    const isOpen = ragDebugContent.classList.toggle('hidden') === false;
    ragDebugToggle.setAttribute('aria-expanded', String(isOpen));
    ragDebugToggle.querySelector('.debug-arrow').classList.toggle('open', isOpen);
  });

  // --- PDF Agent stream ---
  electronAPI.onPDFAgentStream((type, data) => {
    if (type === 'progress') renderAgentSteps(data.step, data.message, data.done);
    if (type === 'analysis') renderAnalysis(data);
    if (type === 'knowledge-stream') renderKnowledgeStream(data);
    if (type === 'knowledge-done') {
      const item = document.getElementById(`knowledge-${data.index}`);
      if (item) item.classList.add('done');
    }
    if (type === 'complete') {
      pdfStatus.textContent = `分析完成: ${data.knowledgeCount} 个知识点已入库`;
      setTimeout(() => { pdfStatus.textContent = ''; }, 5000);
    }
    if (type === 'error') {
      appendInlineError(agentContent, data.message);
      pdfStatus.textContent = '';
    }
  });

  function renderCitations(citations) {
    aiCitations.innerHTML = '';
    for (const c of citations) {
      const div = document.createElement('div');
      div.className = 'citation-item';
      const name = c.filename || c.source || '';
      const page = c.pageRange ? ` - ${c.pageRange}` : '';
      div.textContent = `${c.sourceType === 'pdf' ? '材料' : '网页'} · ${name}${page}`;
      aiCitations.appendChild(div);
    }
  }

  const stepLabels = ['', '解析 PDF', '分析技术栈', '生成知识文档', '存储知识库'];

  function renderAgentSteps(currentStep, message, done) {
    agentSteps.innerHTML = '';
    for (let i = 1; i <= 4; i++) {
      const step = document.createElement('div');
      step.className = 'agent-step';
      if (i < currentStep || (i === currentStep && done)) step.classList.add('done');
      if (i === currentStep && !done) step.classList.add('active');
      step.innerHTML = `<span class="step-num">${i}</span><span class="step-label">${stepLabels[i]}</span>`;
      agentSteps.appendChild(step);
    }
    if (message) pdfStatus.textContent = message;
  }

  function renderAnalysis(data) {
    agentContent.innerHTML = '';
    if (data.summary) {
      const summary = document.createElement('div');
      summary.className = 'agent-summary';
      summary.textContent = data.summary;
      agentContent.appendChild(summary);
    }
    if (data.techStack && data.techStack.length > 0) {
      const tags = document.createElement('div');
      tags.className = 'tech-tags';
      for (const tech of data.techStack) {
        const tag = document.createElement('span');
        tag.className = 'tech-tag';
        tag.textContent = tech;
        tags.appendChild(tag);
      }
      agentContent.appendChild(tags);
    }
  }

  function renderKnowledgeStream(data) {
    if (!agentKnowledgeText[data.index]) {
      agentKnowledgeText[data.index] = '';
      const section = document.createElement('div');
      section.className = 'knowledge-item';
      section.id = `knowledge-${data.index}`;
      section.innerHTML = `<div class="knowledge-topic">${escapeHTML(data.topic)}</div><div class="knowledge-body"></div>`;
      agentContent.appendChild(section);
    }
    agentKnowledgeText[data.index] += data.chunk;
    const body = document.querySelector(`#knowledge-${data.index} .knowledge-body`);
    if (body) body.innerHTML = renderMarkdown(agentKnowledgeText[data.index]);
    agentContent.scrollTop = agentContent.scrollHeight;
  }

  function renderRAGDebug(trace) {
    let html = buildRAGMetricsSummaryHTML(trace);

    html += '<div class="debug-step"><div class="debug-step-label">问题提取</div>';
    if (trace.extractedQuestion) {
      html += `<div class="debug-step-value">${escapeHTML(trace.extractedQuestion.question)}<br><span style="color:var(--muted)">置信度: ${Math.round(trace.extractedQuestion.confidence * 100)}% · 方式: ${escapeHTML(trace.extractedQuestion.method)}</span></div>`;
    } else {
      html += '<div class="debug-step-value" style="color:var(--muted)">未提取到问题</div>';
    }
    html += '</div>';

    html += `<div class="debug-step"><div class="debug-step-label">搜索查询</div><div class="debug-step-value">${escapeHTML(trace.searchQuery || '无')}</div></div>`;

    if (trace.pdfResults && trace.pdfResults.length > 0) {
      html += '<div class="debug-step"><div class="debug-step-label">知识库检索</div>';
      for (const r of trace.pdfResults) {
        const pct = Math.round((r.score || 0) * 100);
        html += `<div class="debug-result-item"><div class="debug-score-bar"><div class="debug-score-fill" style="width:${pct}%"></div></div><div class="debug-result-meta"><span>${escapeHTML(r.filename || '')}</span>${r.position ? `<span class="kb-chunk-tag">${escapeHTML(r.position)}</span>` : ''}${r.domain ? `<span class="kb-chunk-tag group">${escapeHTML(r.domain)}</span>` : ''}<span style="color:var(--accent)">${pct}%</span>${r.page ? `<span>P${escapeHTML(r.page)}</span>` : ''}</div><div class="debug-result-content">${escapeHTML(r.content || '')}</div></div>`;
      }
      html += '</div>';
    }

    if (trace.webResults && trace.webResults.length > 0) {
      html += '<div class="debug-step"><div class="debug-step-label">Web 检索</div>';
      for (const r of trace.webResults) {
        html += `<div class="debug-result-item"><div class="debug-result-meta"><span>${escapeHTML(r.link || '')}</span></div><div class="debug-result-content">${escapeHTML(r.content || '')}</div></div>`;
      }
      html += '</div>';
    }

    if (trace.rankedResults && trace.rankedResults.length > 0) {
      html += '<div class="debug-step"><div class="debug-step-label">最终排序</div>';
      for (const r of trace.rankedResults) {
        const badge = r.sourceType === 'pdf' ? '<span class="citation-badge pdf">PDF</span>' : '<span class="citation-badge web">WEB</span>';
        html += `<div class="debug-result-item"><div class="debug-result-meta">${badge} <span>${escapeHTML(r.filename || '')}</span> <span style="color:var(--accent)">${Math.round((r.score || 0) * 100)}%</span></div><div class="debug-result-content">${escapeHTML(r.contextSnippet || '')}</div></div>`;
      }
      html += '</div>';
    }

    if (trace.promptContext) {
      html += `<div class="debug-step"><div class="debug-step-label">Prompt 组装</div><div class="debug-step-value">上下文长度: ${escapeHTML(trace.promptContext.contextLength)} 字符 · 引用数: ${escapeHTML(trace.promptContext.citationCount)}</div></div>`;
    }

    if (trace.timings) {
      html += '<div class="debug-step"><div class="debug-step-label">耗时</div><div class="debug-timing">';
      if (trace.timings.questionExtraction !== undefined) html += `<div class="debug-timing-item"><span class="debug-timing-label">问题提取</span><span class="debug-timing-value">${escapeHTML(trace.timings.questionExtraction)}ms</span></div>`;
      if (trace.timings.pdfSearch !== undefined) html += `<div class="debug-timing-item"><span class="debug-timing-label">知识检索</span><span class="debug-timing-value">${escapeHTML(trace.timings.pdfSearch)}ms</span></div>`;
      if (trace.timings.webSearch !== undefined) html += `<div class="debug-timing-item"><span class="debug-timing-label">Web 搜索</span><span class="debug-timing-value">${escapeHTML(trace.timings.webSearch)}ms</span></div>`;
      if (trace.timings.total !== undefined) html += `<div class="debug-timing-item"><span class="debug-timing-label">总计</span><span class="debug-timing-value">${escapeHTML(trace.timings.total)}ms</span></div>`;
      html += '</div></div>';
    }

    ragDebugContent.innerHTML = html;
  }

  function showEvidence({ citations, trace }) {
    aiCitations.replaceChildren();
    renderCitations(citations);
    answerEvidence.classList.toggle('hidden', !citations.length && !trace);
    answerEvidenceLabel.textContent = citations.length ? '回答依据 · ' + citations.length + ' 条' : '检索详情';
    ragDebugPanel.classList.toggle('hidden', !trace);
    if (trace) renderRAGDebug(trace);
    aiResponse.dispatchEvent(new CustomEvent('answer-presented', { detail: { citations } }));
  }
  return { requestAICompletion, showEvidence };
}
