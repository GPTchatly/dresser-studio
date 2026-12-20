// The look of the sheets this folder draws: "The Pattern Sheet" of the app (DESIGN.md). A sheet meant
// for reading opens with the app's ink-blue bar in miniature (the mark, then what the sheet shows); a raw plate (one
// render or section) has no bar, only its key. Pictures are placed as recorded, each in a 1px rule.
// run.mjs draw() runs inside the page on its own, so it repeats the few values it needs from INK.
export const INK = {
  blue: '#12355b', red: '#d42b3a', green: '#197a42', amber: '#8a5300', mark: '#ffd400',
  text: '#14202e', muted: '#556474', rule: '#c9d3de', ruleSoft: '#e2e8ef', shellMuted: '#c3d2e3',
  room: '#eef1f4', sheet: '#fdfdfb', card: '#ffffff',
  body: '#8795a5', // body outlines in drawings: between muted ink and the strong rule, 3:1 on the sheet
};
export const SANS = "'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif";
export const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const MARK = '<span class="mark" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">'
  + '<path stroke-width="2.2" d="M6 4h6a8 8 0 0 1 0 16H6z"/><path stroke-width="1.5" stroke-dasharray="2.2 2.4" d="M10 8h2a4 4 0 0 1 0 8h-2z"/></svg></span>';

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:${INK.sheet}}
#sheet{display:inline-block;background:${INK.sheet};color:${INK.text};font:13px/1.4 ${SANS};font-variant-numeric:tabular-nums}
.band{height:44px;display:flex;align-items:center;gap:9px;padding:0 16px;background:${INK.blue};color:#fff;white-space:nowrap}
.mark{width:24px;height:24px;border-radius:3px;background:${INK.red};display:grid;place-items:center;flex:none}
.band h1{margin:0;font-size:15px;font-weight:650;letter-spacing:-0.01em}
.band p{margin:0 0 0 auto;padding-left:32px;font-size:12px;color:${INK.shellMuted}}
.body{padding:16px;display:grid;gap:20px}
.bare .body{padding:0}
h2{margin:0 0 8px;font-size:15px;font-weight:650;letter-spacing:-0.01em;line-height:1.2}
h2 span,figcaption span,.small figcaption{font-weight:400;color:${INK.muted}}
.figures{display:flex;gap:12px;align-items:flex-start}
.grid{display:grid;gap:14px 12px;align-items:start}
figure{margin:0;width:min-content}
figure img{display:block;box-sizing:content-box;border:1px solid ${INK.rule}}
figcaption{padding-top:6px}
figcaption b{font-weight:600}
.small figcaption{padding-top:4px;font-size:12px}
.key{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;padding:9px 16px;border-top:1px solid ${INK.rule};font-size:12px;color:${INK.muted}}
.bare .key{padding:9px 12px}
.key span{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.key b{font-weight:600;color:${INK.text}}
.key i{display:inline-block;flex:none}
`;

// Pieces in the close renders (render2.mjs, render3.mjs), each in the ink of its side as on the pattern table: front
// pieces blue, the straps in full ink and the bodice lighter so the two read apart; back pieces red, the skirts lighter.
// The body is warm grey. Both scripts shade the cloth's other side darker (OTHER_SHADE). They tell the sides apart by
// triangle winding, which differs between front and back pieces, so no warning colour is put on it.
export const PIECE_INKS = { 'dress-front': [140, 172, 210], 'left-strap': [18, 53, 91], 'right-strap': [18, 53, 91], 'back-bodice': [212, 43, 58], 'left-back-skirt': [226, 120, 130], 'right-back-skirt': [226, 120, 130] };
export const OTHER_PIECE = [135, 149, 165], OTHER_SHADE = 0.7, BODY = [205, 200, 195];
const rgb = (c) => `rgb(${c.map(Math.round).join(',')})`;
const PIECES = [['Dress front', 'dress-front'], ['Straps', 'left-strap'], ['Back bodice', 'back-bodice'], ['Back skirts', 'left-back-skirt']].map(([label, id]) => ({ label, color: rgb(PIECE_INKS[id]) }));
export const pieceKey = (otherSide) => [...PIECES, otherSide, { label: 'Body', color: rgb(BODY) }];
export const OTHER_SHADE_KEY = { label: 'Other side of the cloth, a darker shade (front shown)', color: rgb(PIECE_INKS['dress-front'].map((x) => x * OTHER_SHADE)) };

// "Lead: detail" sets the lead in bold and the detail in muted ink; a small caption is muted throughout.
const caption = (text, small) => {
  const at = text.indexOf(': ');
  if (at > 0) return `<b>${esc(text.slice(0, at + 1))}</b> <span>${esc(text.slice(at + 2))}</span>`;
  return small ? esc(text) : `<b>${esc(text)}</b>`;
};

// A heading with a trailing "(note)" sets the note in muted ink.
export const heading = (text) => {
  const m = /^(.*?) \((.*)\)$/.exec(text);
  return `<h2>${m ? `${esc(m[1])} <span>(${esc(m[2])})</span>` : esc(text)}</h2>`;
};

// items: { src, caption, small, width, height }. Without columns the figures sit in one row; with columns, in a grid of
// that many columns `width` px wide.
export function figures(items, { columns, width } = {}) {
  const one = (it) => {
    const size = it.height ? `height:${it.height}px` : `width:${it.width ?? width}px`;
    return `<figure${it.small ? ' class="small"' : ''}><img alt="" style="${size}" src="${it.src}">`
      + `${it.caption ? `<figcaption>${caption(it.caption, it.small)}</figcaption>` : ''}</figure>`;
  };
  if (columns) return `<div class="grid" style="grid-template-columns:repeat(${columns},${width + 2}px)">${items.map((it) => one({ ...it, width })).join('')}</div>`;
  return `<div class="figures">${items.map(one).join('')}</div>`;
}

// items: { label, color, kind: 'chip' (default) | 'line' | 'dash' | 'dot', width, strong }. An item with no colour is text.
export function key(items) {
  const sample = ({ color, kind = 'chip', width = 2 }) => {
    if (!color) return '';
    if (kind === 'line' || kind === 'dash') return `<i style="width:22px;border-top:${width}px ${kind === 'dash' ? 'dashed' : 'solid'} ${color}"></i>`;
    if (kind === 'dot') return `<i style="width:11px;height:11px;border-radius:50%;background:${color};border:1.25px solid ${INK.text}"></i>`;
    return `<i style="width:10px;height:10px;border-radius:2px;background:${color}"></i>`;
  };
  return `<div class="key">${items.map((it) => `<span>${sample(it)}${it.strong ? `<b>${esc(it.label)}</b>` : esc(it.label)}</span>`).join('')}</div>`;
}

// A whole sheet. bare: a raw plate, no bar and no padding.
export function sheetHtml({ title = 'Dresser Studio', meta = 'Default dress redraft', body, keyItems, bare = false }) {
  const band = bare ? '' : `<header class="band">${MARK}<h1>${esc(title)}</h1>${meta ? `<p>${esc(meta)}</p>` : ''}</header>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head>`
    + `<body><div id="sheet"${bare ? ' class="bare"' : ''}>${band}<main class="body">${body}</main>${keyItems ? key(keyItems) : ''}</div></body></html>`;
}

// Photograph the sheet at its own size, once every picture has decoded.
export async function shoot(browser, html, outFile) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await page.setContent(html);
    await page.evaluate(() => Promise.all([...document.images].map((im) => im.decode())));
    await page.locator('#sheet').screenshot({ path: outFile });
  } finally { await page.close(); }
}
