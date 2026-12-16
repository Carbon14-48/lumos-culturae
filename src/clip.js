// Native controls with optional archive excerpt boundaries and repetitions.
export function clipPlayer(video) {
  let start = 0;
  let end = Infinity;
  let repeat = 1;
  let remaining = 1;

  function finish() {
    if (remaining <= 0) return;
    if (--remaining > 0) {
      video.currentTime = start;
      video.play().catch(() => {});
    } else video.pause();
  }
  video.addEventListener('play', () => {
    if (remaining > 0) return;
    remaining = repeat;
    video.currentTime = start;
  });
  video.addEventListener('timeupdate', () => {
    if (!video.paused && video.currentTime >= end) finish();
  });
  video.addEventListener('ended', finish);

  return {
    show(image) {
      ({ start = 0, end = Infinity, repeat = 1 } = image.video);
      remaining = repeat;
      video.hidden = false;
      if (image.src) video.poster = image.src;
      else video.removeAttribute('poster');
      video.preload = 'metadata';
      video.onloadedmetadata = () => { video.currentTime = start; };
      video.src = image.video.src;
    },
    clear() {
      video.pause();
      video.onloadedmetadata = null;
      if (video.hasAttribute('src')) {
        video.removeAttribute('src');
        video.load();
      }
      video.hidden = true;
    },
  };
}
