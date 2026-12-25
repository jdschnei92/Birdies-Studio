// Photo of a paper drawing to smooth shapes. The tracing itself is from the Cookie-Cutter app.
import { bitmapToImageData, loadBitmap, toGray } from './imgutil.js';
import { inkMask, traceShape, WORK } from './trace.js';

async function decode(f) {
  try { return await loadBitmap(f); } catch {
    const im = new Image(), url = URL.createObjectURL(f);
    try {
      im.src = url;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = im.naturalWidth; c.height = im.naturalHeight;
      c.getContext('2d').drawImage(im, 0, 0);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
}

/** Show the photo with its traced outline. Resolves with the trace, or null if closed. */
export async function openPhoto(file, { h, slider, toggle, sheet, toast }) {
  let img;
  try { img = bitmapToImageData(await decode(file), WORK); } catch (e) {
    console.error(e);
    toast(/hei[cf]/i.test(file.type + file.name) ? "This browser can't open that kind of phone photo. Take a screenshot of it and use that." : "That picture couldn't be opened. Try another one.");
    return null;
  }
  const gray = toGray(img), q = { kind: 'drawing', smooth: 3, gaps: 3, ink: 0, pick: null, inner: true };
  const cv = h('canvas'), msg = h('p'), use = h('button', { class: 'big' }, 'Use it');
  let tr = null, t = 0, inkAt = null, mask = null;
  const paint = () => {
    const k = 2, g = cv.getContext('2d');
    cv.width = img.width * k; cv.height = img.height * k;
    const tmp = document.createElement('canvas');
    tmp.width = img.width; tmp.height = img.height;
    tmp.getContext('2d').putImageData(img, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(tmp, 0, 0, cv.width, cv.height);
    if (!tr) return;
    const add = (p, l) => { l.forEach(([x, y], i) => p[i ? 'lineTo' : 'moveTo']((x + 0.5) * k, (y + 0.5) * k)); p.closePath(); };
    const o = new Path2D(), n = new Path2D(), out = new Path2D();
    add(o, tr.loop);
    tr.inner.forEach((l) => add(n, l));
    out.rect(0, 0, cv.width, cv.height);
    out.addPath(o);
    g.fillStyle = '#14213d99';
    g.fill(out, 'evenodd');
    g.fillStyle = '#ffd02e';
    g.fill(n, 'evenodd');
    g.lineJoin = 'round';
    g.lineWidth = cv.width / 130; g.strokeStyle = '#fff'; g.stroke(o);
    g.lineWidth = cv.width / 260; g.strokeStyle = '#ff4f70'; g.stroke(o);
  };
  const run = () => {
    if (inkAt !== q.ink) { mask = inkMask(gray, q.ink); inkAt = q.ink; }
    tr = traceShape(mask, q);
    msg.textContent = !tr ? 'No closed shape found. Try "Close gaps", or a darker pen.' : tr.candidates > 1 ? 'Tap the drawing you want.' : '';
    use.disabled = !tr;
    paint();
  };
  const soon = () => { clearTimeout(t); t = setTimeout(run, 90); };
  return new Promise((done) => {
    const close = (v) => { clearTimeout(t); sheet.hidden = true; sheet.replaceChildren(); done(v); };
    use.onclick = () => close(tr);
    cv.addEventListener('click', (e) => { const b = cv.getBoundingClientRect(); q.pick = [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; run(); });
    sheet.replaceChildren(h('div', { class: 'box' }, h('h2', {}, 'Your drawing'), h('div', { class: 'two' }, cv, h('div', { class: 'col' }, msg,
      slider('Smooth it', q.smooth, 0, 10, (v) => { q.smooth = v; soon(); }),
      slider('Close gaps', q.gaps, 0, 10, (v) => { q.gaps = v; soon(); }),
      slider('Lighter or darker pen', q.ink, -5, 5, (v) => { q.ink = v; soon(); }),
      toggle('Keep the lines inside', q.inner, (v) => { q.inner = v; run(); }),
      h('div', { class: 'row' }, h('button', { class: 'big alt', onclick: () => close(null) }, 'Cancel'), use)))));
    sheet.hidden = false;
    run();
  });
}
