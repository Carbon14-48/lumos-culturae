// One viewer for events and postcards: photos (with archive reference),
// title, date, text and narration.

const $ = (id) => document.getElementById(id);

let current = null;
let index = 0;

export const isOpen = () => !$('viewer').hidden;

export function openViewer(item) {
  current = item;
  index = 0;
  $('v-date').textContent = item.date ?? '';
  $('v-title').textContent = item.title;
  $('v-text').textContent = item.text ?? '';
  $('v-note').textContent = item.placeVerified === false
    ? (item.placeNote ?? 'Position approximative, à vérifier.') : '';
  $('viewer').classList.toggle('is-event', item.kind === 'event');
  $('v-figure').hidden = !item.images?.length && item.kind === 'event';
  const src = item.sources ?? [];
  $('v-sources').innerHTML = src.length
    ? 'Source' + (src.length > 1 ? 's' : '') + ' : ' + src.map((x) =>
      `<a href="${x.url}" target="_blank" rel="noopener">${x.label}</a>`).join(' · ')
    : '';
  $('viewer').hidden = false;
  showImage();
}

export function closeViewer() {
  current = null;
  $('viewer').hidden = true;
  speechSynthesis.cancel();
}

function showImage() {
  const imgs = current.images ?? [];
  const img = imgs[index];
  $('v-img').hidden = !img;
  $('v-missing').hidden = !!img;
  $('v-prev').hidden = $('v-next').hidden = imgs.length < 2;
  $('v-count').textContent = imgs.length > 1 ? `${index + 1} / ${imgs.length}` : '';
  if (img) {
    $('v-img').src = img.src;
    $('v-img').alt = img.caption ?? current.title;
  }
  $('v-caption').textContent = img?.caption ?? '';
  const credit = img ? [img.credit, img.cote && `cote ${img.cote}`].filter(Boolean).join(', ') : '';
  $('v-credit').innerHTML = credit
    ? (img.url ? `<a href="${img.url}" target="_blank" rel="noopener">${credit}</a>` : credit) : '';
}

function go(d) {
  const n = current?.images?.length ?? 0;
  if (n < 2) return;
  index = (index + d + n) % n;
  showImage();
}

$('v-prev').addEventListener('click', () => go(-1));
$('v-next').addEventListener('click', () => go(1));
$('v-close').addEventListener('click', closeViewer);
window.addEventListener('keydown', (ev) => {
  if (!isOpen() || !ev.shiftKey) return;
  if (ev.key === 'ArrowLeft') go(-1);
  if (ev.key === 'ArrowRight') go(1);
});

$('v-speak').addEventListener('click', () => {
  if (!current) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(`${current.title}. ${current.date ?? ''}. ${current.text ?? ''}`);
  u.lang = 'fr-FR';
  speechSynthesis.speak(u);
});
