/**
 * Page du catalogue des ébauches (PDF) : rendue en image dans le navigateur, références en taille réelle.
 * Les dimensions de la page en mm (210 × 297 pour l'A4) sont envoyées avec l'image : le serveur en tire l'échelle
 * exacte (mm/px), sans pièce ni saisie. pdf.js est chargé à la demande (CDN), seulement pour un PDF.
 */
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build';
/** Grand côté de la page rendue (px) : celui du serveur (MAX_IMAGE_EDGE). */
const GRAND_COTE = 2000;
const PT_MM = 25.4 / 72;

export interface PagePdf {
  file: File;
  page: number;
  pages: number;
  largeurMm: number;
  hauteurMm: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjs: Promise<any> | null = null;
const chargerPdfJs = () =>
  (pdfjs ??= import(/* @vite-ignore */ `${PDFJS}/pdf.min.mjs`).then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
    return m;
  }));

export const estPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Rend une page du PDF en PNG (grand côté 2 000 px) avec ses dimensions réelles en mm. */
export async function pagePdf(f: File, choisir: (pages: number) => number | null): Promise<PagePdf | null> {
  const m = await chargerPdfJs();
  const doc = await m.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
  try {
    const n = doc.numPages === 1 ? 1 : choisir(doc.numPages);
    if (!n || n < 1 || n > doc.numPages) return null;
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const k = GRAND_COTE / Math.max(base.width, base.height);
    const vp = page.getViewport({ scale: k });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return null;
    const nom = `${f.name.replace(/\.pdf$/i, '')}-p${n}.png`;
    return { file: new File([blob], nom, { type: 'image/png' }), page: n, pages: doc.numPages, largeurMm: base.width * PT_MM, hauteurMm: base.height * PT_MM };
  } finally {
    void doc.destroy();
  }
}
