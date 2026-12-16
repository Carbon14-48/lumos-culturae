// Plays complete videos or bounded excerpts, including repetitions of a clip.
export function clipPlayer(video, onStop) {
  let playback;

  function clear() {
    playback = undefined;
    video.pause();
    video.onloadedmetadata = null;
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
    video.hidden = true;
  }

  function tryPlay(clip) {
    video.play().catch(() => {
      if (playback === clip) onStop();
    });
  }

  function finish() {
    if (!playback) return;
    if (--playback.remaining > 0) {
      video.currentTime = playback.start;
      tryPlay(playback);
    } else onStop();
  }

  video.addEventListener('timeupdate', () => {
    if (playback && !video.paused && video.currentTime >= playback.end) finish();
  });
  video.addEventListener('ended', () => { if (video.ended) finish(); });
  video.addEventListener('error', () => { if (playback && video.error) onStop(); });

  return {
    play(image) {
      const { src, start = 0, end = Infinity, repeat = 1 } = image.video;
      const clip = { start, end, remaining: repeat };
      playback = clip;
      if (image.src) video.poster = image.src;
      else video.removeAttribute('poster');
      video.onloadedmetadata = () => {
        if (playback === clip && start > 0) video.currentTime = start;
      };
      video.muted = false;
      video.volume = 1;
      video.src = src;
      video.hidden = false;
      tryPlay(clip);
    },
    clear,
  };
}
