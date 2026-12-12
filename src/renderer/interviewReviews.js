import { SUMMARY_TEMPLATES, defaultTemplateId } from '../lib/summaryTemplates.js';
import { summarySections } from '../lib/sessionSummary.js';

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

function templateOptions(scene, selected) {
  const chosen = selected || defaultTemplateId(scene);
  return SUMMARY_TEMPLATES.map(template => `<option value="${escapeHTML(template.id)}"${template.id === chosen ? ' selected' : ''}>${escapeHTML(template.name)}</option>`).join('');
}

export function buildReportSummaryHTML(session, pending = false, error = '') {
  const summary = session.review?.conversationSummary;
  const templatePicker = `<label class="report-template">复盘模板 <select data-summary-template>${templateOptions(session.scene, summary?.templateId)}</select></label>`;
  if (!summary?.headline) {
    const canGenerate = session.segments?.some(turn => turn.text?.trim().length >= 2);
    return `<section class="report-section"><h2>会话摘要</h2>
      <p role="status">${escapeHTML(error || (canGenerate ? '转写已保存，可根据本场对话生成总结。' : '此会话没有可总结的转写。'))}</p>
      ${canGenerate ? `${templatePicker}<button class="report-generate" type="button" data-generate-summary ${pending ? 'disabled' : ''}>${pending ? '正在生成…' : '生成总结'}</button>` : ''}
    </section>`;
  }
  const sections = summarySections(summary).map(section => reportSection(section.title, section.items, '暂无内容。'));
  if (error) sections.unshift(`<p role="status">${escapeHTML(error)}</p>`);
  sections.push(`<div class="report-tools">${templatePicker}<button class="small-btn" type="button" data-regenerate-summary ${pending ? 'disabled' : ''}>换模板重写</button></div>`);
  return sections.join('');
}

function transcriptHTML(session = {}, error = '') {
  const segments = session.segments || [];
  const turns = segments.filter(segment => segment.text?.trim());
  const hasAudio = Boolean(session.tracks?.mic?.filePath || session.tracks?.system?.filePath || session.tracks?.mic?.wavPath || session.tracks?.system?.wavPath);
  const gapCount = (session.gaps || []).filter(gap => !gap.filled && Number(gap.endMs) > Number(gap.startMs)).length;
  const tools = `<div class="report-tools">
      <button class="small-btn" type="button" data-retranscribe="local" data-mode="gaps" ${hasAudio ? '' : 'disabled'}>补转中断片段</button>
      <button class="small-btn" type="button" data-retranscribe="doubao" data-mode="segments" ${hasAudio ? '' : 'disabled'}>用豆包逐段重转</button>
      <input data-replace-from placeholder="查找，如 夏帕">
      <input data-replace-to placeholder="替换为，如 sherpa">
      <button class="small-btn" type="button" data-replace-saved>替换已保存转写</button>
    </div>
    ${gapCount ? `<p class="report-muted">有 ${gapCount} 段识别中断，可以只补转这些缺口。</p>` : ''}
    ${error ? `<p role="status">${escapeHTML(error)}</p>` : ''}`;
  if (!turns.length) return `${tools}<p class="report-muted">此会话没有保存转写。</p>`;
  return tools + turns.map(turn => {
    const speaker = turn.speaker === 'interviewer' || turn.source === 'system' ? '对方' : '我';
    return `<div class="report-turn"><strong>${speaker}</strong> <time>${escapeHTML(turn.timestamp)}</time>
      ${hasAudio ? `<button class="small-btn" type="button" data-retranscribe-segment="${escapeHTML(turn.id)}" data-source="${escapeHTML(turn.source || '')}" data-mode="segment">重转这段</button>` : ''}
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
    else if (tab === 'transcript') reviewDetailContent.innerHTML = transcriptHTML(selected, errors.get(selected.id));
    else reviewDetailContent.innerHTML = buildReviewDetailHTML(selected);
    if (tab === 'summary' && selected.scene === 'coding' && selected.aiInteractions?.length) {
      const answers = document.createElement('section');
      answers.className = 'report-section';
      answers.innerHTML = '<h2>算法练习记录</h2>' + selected.aiInteractions.map((turn, i) =>
        `<details><summary>${i + 1} · ${escapeHTML(turn.question)}</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHTML(turn.answer)}</pre></details>`).join('');
      reviewDetailContent.prepend(answers);
    }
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
    if (button?.id === 'exportMarkdownBtn') {
      if (!selected) return;
      const result = await electronAPI.exportSessionMarkdown(selected.id);
      if (!result.success) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([result.markdown], { type: 'text/markdown' }));
      link.download = (result.filename || 'session.md').replace(/[\\/]/g, '-');
      link.click();
      URL.revokeObjectURL(link.href);
      return;
    }
    if (button?.dataset.reportTab) {
      tab = button.dataset.reportTab;
      render();
      return;
    }
    if (button?.dataset.retranscribe || button?.dataset.retranscribeSegment) {
      const id = selected.id;
      if (pending.has(id)) return;
      pending.add(id);
      errors.delete(id);
      render();
      try {
        const result = await electronAPI.retranscribeSession({
          id,
          engine: button.dataset.retranscribe || 'local',
          segmentId: button.dataset.retranscribeSegment || '',
          source: button.dataset.source || '',
          mode: button.dataset.mode || (button.dataset.retranscribeSegment ? 'segment' : ''),
        });
        if (!result.success) throw new Error(result.error || '重转写失败');
        if (selected?.id === id) selected = result.session;
      } catch (error) {
        errors.set(id, error.message);
      } finally {
        pending.delete(id);
        if (selected?.id === id) render();
      }
      return;
    }
    if (button?.hasAttribute('data-replace-saved')) {
      const from = reviewDetailContent.querySelector('[data-replace-from]')?.value.trim();
      const to = reviewDetailContent.querySelector('[data-replace-to]')?.value.trim();
      if (!from || !to) return;
      const result = await electronAPI.replaceSessionText({ id: selected.id, from, to, saveGlossary: true });
      if (result.success) selected = result.session;
      else errors.set(selected.id, result.error || '替换失败');
      render();
      return;
    }
    if (!button?.hasAttribute('data-generate-summary') && !button?.hasAttribute('data-regenerate-summary')) return;
    const id = selected.id;
    const templateId = reviewDetailContent.querySelector('[data-summary-template]')?.value || '';
    const force = button.hasAttribute('data-regenerate-summary');
    if (pending.has(id)) return;
    pending.add(id);
    errors.delete(id);
    render();
    try {
      const result = await electronAPI.generateSessionSummary({ id, templateId, force });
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
