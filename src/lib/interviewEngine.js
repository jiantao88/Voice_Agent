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

    await this.#copilot(text, background, send, position);
  }

  async #copilot(text, background, send, position) {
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

    let fullResponse = '';
    let llmMetrics = null;
    let citations = [];
    if (ragResponse.searchPerformed && ragResponse.context.combinedContext) {
      citations = ragResponse.context.citations;
      fullResponse = await this.#stream(send, [
        { role: 'system', content: '你是一位专业的面试助手。回答必须是一段简短、自然、可直接复述的中文口语，不要使用标题或列表。' },
        { role: 'user', content: buildContextualRAGPrompt(background, text, history, extractedQ, ragResponse.context.combinedContext) },
      ], { onMetrics: metrics => { llmMetrics = metrics; } });
      this.#sendRagTimingUpdate(send, ragResponse.debugTrace, llmMetrics);
      send('ai-stream-end', { citations });
    } else {
      fullResponse = await this.#stream(send, [
        { role: 'system', content: '你是一位专业的面试助手。回答必须是一段简短、自然、可直接复述的中文口语，不要使用标题或列表。' },
        { role: 'user', content: buildPrompt(background, text) },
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
