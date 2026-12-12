export async function safePdfParse(buffer) {
  const { PDFParse } = await import('pdf-parse');
  const uint8 = new Uint8Array(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength || buffer.length);
  const parser = new PDFParse({ data: uint8 });
  try {
    const result = await parser.getText();
    return { text: result.pages.map(page => page.text).join('\n'), numpages: result.pages.length };
  } finally {
    await parser.destroy();
  }
}
