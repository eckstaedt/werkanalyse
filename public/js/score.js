// PDF laden (pdf.js), Grundbilder der Seiten einmalig rendern.
import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs';
import { layoutPages } from './model.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

const BASE_RES = 2.5; // Pixel pro PDF-Punkt für das Grundbild

export async function loadScore(url = '/score.pdf') {
  const pdf = await pdfjsLib.getDocument({ url, isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) pages.push(await pdf.getPage(i));
  const sizes = pages.map((p) => { const v = p.getViewport({ scale: 1 }); return { w: v.width, h: v.height }; });
  const layout = layoutPages(sizes);
  let map = null;
  try { const r = await fetch('/api/scoremap'); if (r.ok) map = await r.json(); } catch { /* ohne Taktkarte */ }

  const images = await Promise.all(pages.map(async (page) => {
    const vp = page.getViewport({ scale: BASE_RES });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    return URL.createObjectURL(blob);
  }));
  return { pdf, pages, layout, images, map };
}
