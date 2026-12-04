// Text layer of a PDF, read in the browser (pdf.js loads on first use). Bills made by software (Amazon, Meta, Google, Shiprocket …)
// carry their text, so the reader can send that text to Claude instead of the PDF: far fewer tokens than page images.
// Scanned PDFs have no text layer: `usableText` says no, and the PDF itself is sent.
export interface PdfText { text: string; pages: number }

export async function pdfText(file: File, maxPages = 40): Promise<PdfText | null> {
  try {
    const pdfjs = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.js?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = Math.min(doc.numPages, maxPages);
    if (doc.numPages > maxPages) return null; // a long file: let Claude see all of it
    const out: string[] = [];
    for (let i = 1; i <= pages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = '';
      const lines: string[] = [];
      for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
        line += (line && it.str ? ' ' : '') + (it.str ?? '');
        if (it.hasEOL) { lines.push(line.trim()); line = ''; }
      }
      if (line.trim()) lines.push(line.trim());
      out.push(`--- Page ${i} ---\n${lines.filter(Boolean).join('\n')}`);
    }
    await doc.destroy();
    return { text: out.join('\n'), pages };
  } catch {
    return null;
  }
}

/** Enough real text on every page to read the bill from it (a scan gives almost none), and text a person can read: some PDFs
 *  (Porter's monthly tax invoice, 4 Dec 2026) carry a text layer in a scrambled font ("TvDad luvNiD"). Such a file goes as the PDF. */
export const usableText = (t: PdfText | null): t is PdfText =>
  !!t && t.text.replace(/--- Page \d+ ---|\s+/g, '').length >= 120 * t.pages && /\d/.test(t.text) && readableText(t.text);

const BILL_WORDS = ['total', 'subtotal', 'invoice', 'bill', 'memo', 'note', 'receipt', 'gst', 'igst', 'cgst', 'sgst', 'gstin', 'amount', 'date'];
/** A real text layer holds at least 3 bill words and few odd characters (soft hyphens, broken glyphs). */
export function readableText(text: string): boolean {
  const low = text.toLowerCase();
  const odd = (text.match(/[\u00ad\u2010-\u2012\ufffd]/g) ?? []).length;
  return BILL_WORDS.filter((w) => new RegExp(`\\b${w}\\b`).test(low)).length >= 3 && odd < text.length * 0.01;
}
