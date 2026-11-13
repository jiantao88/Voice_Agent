import { getConfiguredChatModel, streamChat } from './gemini.js';
import { ragOrchestrator } from './ragOrchestrator.js';
import { conversationBuffer } from './conversationBuffer.js';
import { interviewSessionStore } from './interviewSessionStore.js';
import {
  buildPrompt, buildContextualRAGPrompt,
  buildSummarizerPrompt, buildInterviewerPrompt, buildQuestionRecommendPrompt,
} from './prompts.js';

class InterviewEngine {
  #activePosition = '';

  setActivePosition(position) {
    this.#activePosition = position;
  }

  async process(text, mode, background, send, options = {}) {
    const position = options.position || this.#activePosition;

    if (mode === 'summarizer') {
      await this.#stream(send, [{ role: 'user', content: buildSummarizerPrompt(text) }]);
      send('ai-stream-end', { citations: [] });
      return;
    }

    if (mode === 'interviewer-evaluate') {
      await this.#stream(send, [
        { role: 'system', content: '你是一位资深技术面试官，请用中文回答。' },
        { role: 'user', content: buildInterviewerPrompt(background, '', text) },
      ]);
      send('ai-stream-end', { citations: [] });
      return;
    }

    if (mode === 'interviewer-recommend') {
      await this.#stream(send, [
        { role: 'system', content: '你是一位资深技术面试官，请用中文回答。' },
        { role: 'user', content: buildQuestionRecommendPrompt(background, text) },
      ]);
      send('ai-stream-end', { citations: [] });
      return;
    }

    await this.#copilot(text, background, send, position, options.scene);
  }

  async #copilot(text, background, send, position, scene = 'interview') {
    const pipelineStart = Date.now();
    send('ai-progress', {
      stage: 'rag',
      message: '正在提取问题并检索知识',
      elapsedMs: 0,
    });
    conversationBuffer.addTurn('user', text);
    const contextHint = conversationBuffer.getSearchHint();
    const history = conversationBuffer.getRecentContext();

    let detectedQuestion = text;
    const ragResponse = await ragOrchestrator.processTranscript(text, background, {
      position,
      contextHint,
      debug: true,
      onQuestion: question => {
        detectedQuestion = question;
        send('ai-question', question);
        send('ai-progress', {
          stage: 'rag',
          message: '问题识别完成，正在检索知识',
          elapsedMs: Date.now() - pipelineStart,
        });
      },
    });

    const extractedQ = ragResponse.extractedQuestion?.question || detectedQuestion;

    if (ragResponse.debugTrace) {
      send('rag-debug', ragResponse.debugTrace);
    }
    send('ai-progress', {
      stage: 'llm',
      message: `知识检索完成，正在等待 ${getConfiguredChatModel()} 首字`,
      elapsedMs: Date.now() - pipelineStart,
      ragMs: ragResponse.debugTrace?.timings?.total,
    });

    const scenarioPrompt = scene === 'court'
      ? '你是材料核对与表达助手。根据材料组织简短的事实陈述草稿，明确区分已知事实和待核对内容。不得虚构日期、金额、当事人、法律结论或引用。没有依据就说明资料不足，不以面试者身份回答。'
      : '你是文档讨论助手。根据提供的材料回答当前问题，使用三到五句自然中文，先给结论再补充依据。材料未说明的事实要明确标记，不能编造。';
    const scenarioContent = `当前问题：${extractedQ}\n对话：${text}\n补充要求：${background || ''}\n可用材料：${ragResponse.context?.combinedContext || '没有检索到相关材料'}`;
    let fullResponse = '';
    let llmMetrics = null;
    let citations = [];
    if (ragResponse.searchPerformed && ragResponse.context.combinedContext) {
      citations = ragResponse.context.citations;
      fullResponse = await this.#stream(send, [
        { role: 'system', content: scene === 'interview' ? '你是一位专业的面试助手。回答必须是一段简短、自然、可直接复述的中文口语，不要使用标题或列表。' : scenarioPrompt },
        { role: 'user', content: scene === 'interview' ? buildContextualRAGPrompt(background, text, history, extractedQ, ragResponse.context.combinedContext) : scenarioContent },
      ], { onMetrics: metrics => { llmMetrics = metrics; } });
      this.#sendRagTimingUpdate(send, ragResponse.debugTrace, llmMetrics);
      send('ai-stream-end', { citations });
    } else {
      fullResponse = await this.#stream(send, [
        { role: 'system', content: scene === 'interview' ? '你是一位专业的面试助手。回答必须是一段简短、自然、可直接复述的中文口语，不要使用标题或列表。' : scenarioPrompt },
        { role: 'user', content: scene === 'interview' ? buildPrompt(background, text) : scenarioContent },
      ], { onMetrics: metrics => { llmMetrics = metrics; } });
      this.#sendRagTimingUpdate(send, ragResponse.debugTrace, llmMetrics);
      send('ai-stream-end', { citations: [] });
    }

    interviewSessionStore.recordAIInteraction({ question: extractedQ, answer: fullResponse, citations });
    conversationBuffer.addTurn('assistant', fullResponse);
  }

  async #stream(send, messages, options = {}) {
    const model = getConfiguredChatModel();
    const requestStart = Date.now();
    let providerMetrics = {};
    const stream = await streamChat(messages, model, {
      onProviderMetrics: metrics => {
        providerMetrics = metrics;
      },
    });
    const streamOpenLatency = Date.now() - requestStart;
    let full = '';
    let firstTokenLatency = null;
    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content;
      if (content) {
        if (firstTokenLatency === null) firstTokenLatency = Date.now() - requestStart;
        send('ai-stream', content);
        full += content;
      }
    }
    options.onMetrics?.({
      ...providerMetrics,
      model,
      streamOpen: streamOpenLatency,
      firstToken: firstTokenLatency ?? Date.now() - requestStart,
      total: Date.now() - requestStart,
      outputChars: full.length,
    });
    return full;
  }

  #sendRagTimingUpdate(send, debugTrace, llmMetrics) {
    if (!debugTrace || !llmMetrics) return;
    debugTrace.llmMetrics = llmMetrics;
    send('rag-debug', debugTrace);
  }
}

export const interviewEngine = new InterviewEngine();
