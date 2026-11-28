function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function buildSessionListItemHTML(session) {
  const title = escapeHTML(session.title || '未命名会话');
  const position = session.position ? `<span class="review-session-tag">${escapeHTML(session.position)}</span>` : '';
  const questionCount = Number(session.questionCount || 0);
  const statsHTML = questionCount > 0
    ? `
      <span>${questionCount} 题</span>
      <span>薄弱 ${Number(session.weakQuestionCount || 0)}</span>
      <span>入库 ${Number(session.knowledgeCount || 0)}</span>
    `
    : `<span>${session.summaryHeadline ? '已总结' : '待总结'}</span>`;
  return `
    <div class="review-session-main">
      <div class="review-session-title">${title}</div>
      <div class="review-session-meta">${escapeHTML(formatDate(session.startedAt))} ${position}</div>
    </div>
    <div class="review-session-stats">${statsHTML}</div>
  `;
}

export function buildReviewDetailHTML(session = {}) {
  const review = session.review || {};
  const summary = review.summary || {};
  const weakQuestions = review.weakQuestions || [];
  const conversation = review.conversationSummary;
  const noQuestionHint = Number(summary.totalQuestions || 0) === 0 && !conversation?.headline
    ? '<div class="review-no-question-hint">没有识别到明确的面试官问题。真实面试复盘建议开启系统音频捕获（对方声音），或确保转写里有面试官问句。</div>'
    : '';
  const weakHTML = weakQuestions.length > 0
    ? weakQuestions.map((item, index) => `
      <div class="review-weak-item">
        <div class="review-weak-head">
          <span class="review-weak-index">Q${index + 1}</span>
          <span class="review-weak-issue">${escapeHTML(item.issue || '待改进')}</span>
          <span class="review-weak-score">${Number(item.score || 0)}/5</span>
        </div>
        <div class="review-weak-question">${escapeHTML(item.question)}</div>
        ${item.answer ? `<div class="review-weak-answer"><span>本次回答</span>${escapeHTML(item.answer)}</div>` : '<div class="review-weak-answer muted">本次没有形成有效回答</div>'}
        <div class="review-weak-advice"><span>下次建议</span>${escapeHTML(item.advice || '')}</div>
        ${item.domain ? `<div class="review-weak-domain">${escapeHTML(item.domain === 'interview_review' ? '面试复盘' : item.domain)}</div>` : ''}
      </div>
    `).join('')
    : '<div class="review-empty">本场没有识别到薄弱问题。</div>';

  return `
    <div class="review-detail-summary">
      <div class="review-detail-title">复盘概览</div>
      <div class="review-summary-grid">
        <div><strong>${Number(summary.totalQuestions || 0)}</strong><span>问题数</span></div>
        <div><strong>${Number(summary.weakQuestionCount || 0)}</strong><span>薄弱</span></div>
        <div><strong>${Number(summary.unansweredCount || 0)}</strong><span>未答上</span></div>
        <div><strong>${Number(session.knowledgeCount || 0)}</strong><span>入库</span></div>
      </div>
      <div class="review-overall-advice">${escapeHTML(review.overallAdvice || '暂无整体建议。')}</div>
      ${noQuestionHint}
      <div class="review-knowledge-status">入库 ${Number(session.knowledgeCount || 0)} 条</div>
    </div>
    <div class="review-detail-title">薄弱问题</div>
    <div class="review-weak-list">${weakHTML}</div>
  `;
}

function reportSection(title, items, emptyText) {
  const body = items?.length
    ? `<ul>${items.map(item => `<li>${escapeHTML(item)}</li>`).join('')}</ul>`
    : `<p>${emptyText}</p>`;
  return `<section class="report-section"><h2>${title}</h2>${body}</section>`;
}

export function buildReportSummaryHTML(session, pending = false, error = '') {
  const summary = session.review?.conversationSummary;
  if (!summary?.headline) {
    const canGenerate = session.segments?.some(turn => turn.text?.trim().length >= 2);
    return `<section class="report-section"><h2>会话摘要</h2>
      <p role="status">${escapeHTML(error || (canGenerate ? '转写已保存，可根据本场对话生成总结。' : '此会话没有可总结的转写。'))}</p>
      ${canGenerate ? `<button class="report-generate" type="button" data-generate-summary ${pending ? 'disabled' : ''}>${pending ? '正在生成…' : '生成总结'}</button>` : ''}
    </section>`;
  }
  const sections = [reportSection(summary.source === 'local' ? '转写摘录' : '讨论要点', summary.points, '暂无讨论要点。')];
  for (const [field, title, empty] of [
    ['decisions', '已达成的决定', '本次对话未提及明确决定。'],
    ['actions', '待办事项', '本次对话未提及待办事项。'],
    ['openQuestions', '待讨论问题', '本次对话未留下待讨论的问题。'],
  ]) {
    if (Array.isArray(summary[field])) sections.push(reportSection(title, summary[field], empty));
  }
  return sections.join('');
}

function transcriptHTML(segments = []) {
  const turns = segments.filter(segment => segment.text?.trim());
  if (!turns.length) return '<p class="report-muted">此会话没有保存转写。</p>';
  return turns.map(turn => {
    const speaker = turn.speaker === 'interviewer' || turn.source === 'system' ? '对方' : '我';
    return `<div class="report-turn"><strong>${speaker}</strong> <time>${escapeHTML(turn.timestamp)}</time>
      <p>${escapeHTML(turn.text)}</p></div>`;
  }).join('');
}

function formatReportMeta(session) {
  const start = new Date(session.startedAt), end = new Date(session.endedAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  const clock = date => date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  const duration = seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
  return [start.toLocaleDateString('zh-CN'), `${clock(start)} – ${clock(end)}`, duration, session.position].filter(Boolean).join('　·　');
}

export function createInterviewReviews({ elements, electronAPI, showReport }) {
  const { reviewSessionList, reviewDetailPanel, reviewDetailTitle, reviewDetailContent, reviewRefreshBtn } = elements;
  const pending = new Set();
  const errors = new Map();
  let selected = null;
  let tab = 'summary';
  let openRequest = 0;

  async function refreshReviewSessions() {
    const result = await electronAPI.listInterviewSessions();
    reviewSessionList.replaceChildren();
    if (!result.success || !result.sessions?.length) {
      reviewSessionList.textContent = result.success ? '还没有已保存的会话。' : '读取会话失败，请刷新重试。';
      return;
    }
    for (const session of result.sessions) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'review-session-item';
      item.innerHTML = buildSessionListItemHTML(session);
      item.onclick = async () => {
        const request = ++openRequest;
        const result = await electronAPI.getInterviewSession(session.id);
        if (request !== openRequest || document.body.dataset.page !== 'history') return;
        if (result.success) showSession(result.session);
        else item.textContent = result.error || '读取会话失败，请重试。';
      };
      reviewSessionList.append(item);
    }
  }

  function render() {
    reviewDetailTitle.textContent = selected.review?.conversationSummary?.headline || selected.title || '会话报告';
    reviewDetailPanel.querySelector('#reportMeta').textContent = formatReportMeta(selected);
    for (const button of reviewDetailPanel.querySelectorAll('[data-report-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.reportTab === tab));
    }
    if (tab === 'summary') reviewDetailContent.innerHTML = buildReportSummaryHTML(selected, pending.has(selected.id), errors.get(selected.id));
    else if (tab === 'transcript') reviewDetailContent.innerHTML = transcriptHTML(selected.segments);
    else reviewDetailContent.innerHTML = buildReviewDetailHTML(selected);
  }

  function showSession(session) {
    openRequest++;
    selected = session;
    tab = 'summary';
    render();
    showReport();
    reviewDetailPanel.querySelector('.report-scroll').scrollTop = 0;
  }

  reviewDetailPanel.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (button?.dataset.reportTab) {
      tab = button.dataset.reportTab;
      render();
      return;
    }
    if (!button?.hasAttribute('data-generate-summary')) return;
    const id = selected.id;
    if (pending.has(id)) return;
    pending.add(id);
    errors.delete(id);
    render();
    try {
      const result = await electronAPI.generateSessionSummary(id);
      if (!result.success) throw new Error(result.error || '生成失败，请重试。');
      if (selected?.id === id) selected = result.session;
      await refreshReviewSessions();
    } catch (error) {
      errors.set(id, error.message);
    } finally {
      pending.delete(id);
      if (selected?.id === id) render();
    }
  });
  reviewRefreshBtn.addEventListener('click', refreshReviewSessions);
  return { refreshReviewSessions, showSession };
}
