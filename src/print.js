// Printable postcards: A4 landscape sheets of 4 cards (148.5 × 105 mm).
// Each front sheet is followed by its back sheet, columns swapped so that the
// backs line up when printed double-sided (flip on the short edge).
// The back carries the first quiz question, or the story, and a QR code.

import '@fontsource/cormorant-garamond/700.css';
import '@fontsource/cormorant-garamond/600-italic.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';
import './print.css';
import QRCode from 'qrcode';
import { loadContent } from './content.js';
import { mediaLayout } from './media-layout.js';
import { hasQuiz, readDescription } from './memory-description.js';

const base = location.origin;
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  document.querySelector('.warn').hidden = false;
  document.querySelector('.warn .base').textContent = base;
}

const { memories } = await loadContent();
const cards = memories.filter((memory) => !memory.hidden && memory.aliases?.some((alias) => alias.startsWith('card:')))
  .map((memory) => ({ ...memory, media: mediaLayout(memory).main }))
  .filter((memory) => memory.media?.src);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const front = (c) => `<div class="card front">
  <img src="${esc(c.media.src)}" alt="" />
  <span class="title">${esc(c.title)}</span><span class="year">${c.year == null ? '' : Math.floor(c.year)}</span>
</div>`;

async function back(c) {
  const q = hasQuiz(c) ? c.quiz[0] : undefined;
  const qr = await QRCode.toString(`${base}/?souvenir=${encodeURIComponent(c.id)}${q ? '&q=0' : ''}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
  return `<div class="card back">
    <div class="left">
      <p class="kicker">${esc(c.title)}${c.year == null ? '' : ` · ${Math.floor(c.year)}`}</p>
      ${q ? `${q.intro ? `<p class="intro">${esc(q.intro)}</p>` : ''}
      <p class="q">${esc(q.question)}</p>
      <ol>${q.choices.map((choice) => `<li>${esc(choice)}</li>`).join('')}</ol>` : `<p class="intro">${esc(readDescription(c.text))}</p>`}
    </div>
    <div class="right">
      <div class="stamp"><img src="${esc(c.media.src)}" alt="" /></div>
      <div class="qr">${qr}</div>
      <p class="scan">${q ? 'Scannez pour participer au quiz' : 'Scannez pour ouvrir le souvenir'}</p>
      <p class="brand">Lumos Culturae · Montbéliard</p>
    </div>
  </div>`;
}

const empty = '<div class="card empty"></div>';
const sheets = [];
for (let i = 0; i < cards.length; i += 4) {
  const group = cards.slice(i, i + 4);
  while (group.length < 4) group.push(null);
  sheets.push(`<section class="sheet">${group.map((c) => (c ? front(c) : empty)).join('')}</section>`);
  // Backs: swap left/right in each row.
  const order = [1, 0, 3, 2].map((k) => group[k]);
  const backs = await Promise.all(order.map((c) => (c ? back(c) : empty)));
  sheets.push(`<section class="sheet">${backs.join('')}</section>`);
}
document.getElementById('sheets').innerHTML = sheets.join('');
