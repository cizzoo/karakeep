import type { ZNewPdfAnnotation } from "@karakeep/shared/types/pdfAnnotations";

// The small subset of the pdf.js API (`globalThis.pdfjsLib` inside the
// vendored viewer, see apps/web/public/pdfjs) that we rely on.
interface PdfJsAnnotation {
  subtype?: string;
  rect?: ArrayLike<number>;
  color?: ArrayLike<number> | null;
  contentsObj?: { str?: string } | null;
  // Text under markup annotations (highlight, underline, ...).
  overlaidText?: string;
  // Lines of a free text annotation.
  textContent?: string[];
}

interface PdfJsPage {
  getAnnotations(params?: { intent?: string }): Promise<PdfJsAnnotation[]>;
}

interface PdfJsDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
}

// Where pdf.js finds its CMaps, standard fonts and wasm decoders. Needed to
// map glyphs back to text (e.g. CJK fonts) when reading highlighted text.
export interface PdfJsResourceUrls {
  cMapUrl?: string;
  standardFontDataUrl?: string;
  wasmUrl?: string;
}

export interface PdfJsLib {
  getDocument(params: { data: Uint8Array } & PdfJsResourceUrls): {
    promise: Promise<PdfJsDocument>;
    destroy(): Promise<void>;
  };
}

// Annotations that are part of the document's structure rather than
// something the reader added.
const IGNORED_SUBTYPES = new Set(["Link", "Widget", "Popup"]);

const MAX_TEXT_LENGTH = 20_000;

function toHexColor(color: ArrayLike<number> | null | undefined) {
  if (!color || color.length < 3) {
    return null;
  }
  return (
    "#" +
    Array.from(color)
      .slice(0, 3)
      .map((c) => Math.round(c).toString(16).padStart(2, "0"))
      .join("")
  );
}

function clean(text: string | null | undefined) {
  const trimmed = text?.trim();
  return trimmed ? trimmed.slice(0, MAX_TEXT_LENGTH) : null;
}

export function toNewPdfAnnotation(
  annotation: PdfJsAnnotation,
  pageIndex: number,
): ZNewPdfAnnotation | null {
  const subtype = annotation.subtype;
  if (!subtype || IGNORED_SUBTYPES.has(subtype) || !annotation.rect) {
    return null;
  }
  const rect = Array.from(annotation.rect);
  if (rect.length !== 4 || rect.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const type = subtype.toLowerCase();
  const contents = clean(annotation.contentsObj?.str);
  // For free text annotations, the contents *are* the typed text.
  const isFreeText = type === "freetext";
  return {
    pageIndex,
    type,
    color: toHexColor(annotation.color),
    text: isFreeText
      ? (clean(annotation.textContent?.join("\n")) ?? contents)
      : clean(annotation.overlaidText),
    note: isFreeText ? null : contents,
    rect: rect as [number, number, number, number],
  };
}

/**
 * Lists the reader annotations of a PDF file. Used on the bytes produced by
 * `saveDocument()`, so that it sees both pre-existing annotations and the
 * ones just drawn in the viewer.
 */
export async function extractPdfAnnotations(
  pdfjsLib: PdfJsLib,
  data: Uint8Array,
  resourceUrls: PdfJsResourceUrls = {},
): Promise<ZNewPdfAnnotation[]> {
  // pdf.js transfers the buffer to its worker, so hand it a copy.
  const loadingTask = pdfjsLib.getDocument({
    ...resourceUrls,
    data: data.slice(),
  });
  try {
    const doc = await loadingTask.promise;
    const result: ZNewPdfAnnotation[] = [];
    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1);
      const annotations = await page.getAnnotations({ intent: "display" });
      for (const annotation of annotations) {
        const parsed = toNewPdfAnnotation(annotation, i);
        if (parsed) {
          result.push(parsed);
        }
      }
    }
    return result;
  } finally {
    await loadingTask.destroy();
  }
}
