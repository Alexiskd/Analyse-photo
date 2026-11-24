/**
 * Luminosité et contraste de l'affichage : pixel × contraste + luminosité (même formule qu'avant), appliqués en une
 * seule passe par le filtre du canvas (filtre SVG feComponentTransfer, calcul fait par le navigateur) au lieu de
 * relire et réécrire chaque pixel en JavaScript. Repli sur l'ancien calcul si le navigateur n'a pas ctx.filter.
 */
let seq = 0;

function svgFilter(b: number, c: number): string {
  const id = `ap-bc-${++seq}`;
  const NS = 'http://www.w3.org/2000/svg';
  let svg = document.getElementById('ap-filters') as SVGSVGElement | null;
  if (!svg) {
    svg = document.createElementNS(NS, 'svg');
    svg.id = 'ap-filters';
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    document.body.appendChild(svg);
  }
  svg.replaceChildren();
  const filter = document.createElementNS(NS, 'filter');
  filter.id = id;
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  const fct = document.createElementNS(NS, 'feComponentTransfer');
  for (const ch of ['feFuncR', 'feFuncG', 'feFuncB']) {
    const f = document.createElementNS(NS, ch);
    f.setAttribute('type', 'linear');
    f.setAttribute('slope', String(c));
    f.setAttribute('intercept', String(b / 255));
    fct.appendChild(f);
  }
  filter.appendChild(fct);
  svg.appendChild(filter);
  return id;
}

/** Le navigateur applique-t-il vraiment un filtre SVG url(#…) sur le canvas ? (vérifié une fois sur un pixel) */
let filterOk: boolean | null = null;
function canFilter(): boolean {
  if (filterOk !== null) return filterOk;
  try {
    const a = document.createElement('canvas');
    a.width = a.height = 1;
    const actx = a.getContext('2d')!;
    actx.fillStyle = 'rgb(100,100,100)';
    actx.fillRect(0, 0, 1, 1);
    const t = document.createElement('canvas');
    t.width = t.height = 1;
    const tctx: CanvasRenderingContext2D = t.getContext('2d', { willReadFrequently: true })!;
    if (!('filter' in (tctx as object))) return (filterOk = false);
    tctx.filter = `url(#${svgFilter(128, 1)})`;
    tctx.drawImage(a, 0, 0);
    filterOk = tctx.getImageData(0, 0, 1, 1).data[0] > 200; // 100 + 128 attendu
  } catch {
    filterOk = false;
  }
  return filterOk;
}

export function adjustImage(src: ImageBitmap, b: number, c: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx: CanvasRenderingContext2D = canvas.getContext('2d')!;
  if (canFilter()) {
    ctx.filter = `url(#${svgFilter(b, c)})`;
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
    return canvas;
  }
  ctx.drawImage(src, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    px[i] = px[i] * c + b;
    px[i + 1] = px[i + 1] * c + b;
    px[i + 2] = px[i + 2] * c + b;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}
