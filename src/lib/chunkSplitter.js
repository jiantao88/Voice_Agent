export function splitPdfIntoChunks(pdfData, chunkSize = 150) {
  const text = pdfData.text.replace(/\n{3,}/g, '\n\n').replace(/\s{3,}/g, ' ').trim();
  const sentences = text.split(/[.!?。！？]+/).filter(s => s.trim().length > 0);
  const chunks = [];
  const avgCharsPerPage = Math.ceil(text.length / (pdfData.numpages || 1));

  let currentChunk = '';
  let currentWordCount = 0;
  let chunkStartPos = 0;

  function pushChunk() {
    const content = currentChunk.trim();
    if (!content) return;
    const page = Math.max(1, Math.ceil(chunkStartPos / avgCharsPerPage));
    chunkStartPos += currentChunk.length;
    const endPage = Math.min(pdfData.numpages || 1, Math.ceil(chunkStartPos / avgCharsPerPage));
    chunks.push({ content, page, startPage: page, endPage });
  }

  for (const sentence of sentences) {
    const words = sentence.trim().split(/\s+/).length;
    const sentenceText = sentence.trim() + '. ';

    if (currentWordCount + words > chunkSize && currentChunk.length > 0) {
      pushChunk();
      currentChunk = sentenceText;
      currentWordCount = words;
    } else {
      currentChunk += sentenceText;
      currentWordCount += words;
    }
  }

  pushChunk();
  return chunks;
}

export function splitMarkdownByHeadings(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const chunks = [];
  let currentHeading = '';
  let currentContent = '';
  let openFence = '';

  function flush() {
    const body = currentContent.trim();
    if (body) chunks.push({ heading: currentHeading, content: [currentHeading, body].filter(Boolean).join('\n') });
  }

  for (const line of lines) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)/);
    if (openFence) {
      currentContent += line + '\n';
      if (fence && fence[1][0] === openFence[0] && fence[1].length >= openFence.length && /^[ \t]*$/.test(fence[2])) {
        openFence = '';
      }
      continue;
    }
    if (fence && (fence[1][0] === '~' || !fence[2].includes('`'))) {
      openFence = fence[1];
    }
    const match = line.match(/^(#{1,3})\s+(.+)/);
    if (match) {
      flush();
      currentHeading = line;
      currentContent = '';
    } else {
      currentContent += line + '\n';
    }
  }
  flush();
  return chunks;
}
