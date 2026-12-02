// Partituren laden (pdf.js). Die Grundbilder der Seiten werden im Hintergrund gerendert.
import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs';
import { layoutColumns, prepareMap } from './model.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

const BASE_RES = 2; // Pixel pro PDF-Punkt für das Grundbild (beim Zoomen wird scharf nachgerendert)

export async function loadScore() {
  const list = await (await fetch('/api/scores')).json();
  const docs = await Promise.all(list.map(async (s) => {
    const pdf = await pdfjsLib.getDocument({ url: `/scores/${s.id}.pdf`, isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) pages.push(await pdf.getPage(i));
    let raw = null;
    try { const r = await fetch(`/api/scoremap/${s.id}`); if (r.ok) raw = await r.json(); } catch { /* ohne Taktkarte */ }
    return { ...s, pdf, pages, raw };
  }));
  const layout = layoutColumns(docs.map((d) => ({
    id: d.id, name: d.name, sizes: d.pages.map((p) => { const v = p.getViewport({ scale: 1 }); return { w: v.width, h: v.height }; }),
  })));
  const pages = docs.flatMap((d) => d.pages);
  const maps = docs.map((d, i) => prepareMap(d.raw, layout.columns[i].first, d.id));

  // Grundbilder nacheinander rendern (erste Partitur zuerst), Stages warten auf die Promises
  const resolvers = [];
  const images = pages.map(() => new Promise((ok) => resolvers.push(ok)));
  (async () => {
    for (let i = 0; i < pages.length; i++) {
      const vp = pages[i].getViewport({ scale: BASE_RES });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await pages[i].render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
      resolvers[i](URL.createObjectURL(blob));
    }
  })();
  return { pages, layout, images, maps, scores: docs.map(({ id, name }) => ({ id, name })) };
}
