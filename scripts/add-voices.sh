#!/usr/bin/env bash
# Converts the team's recordings (from /studio.html) into public/audio/<id>.mp3.
#   scripts/add-voices.sh ~/Downloads/*.webm ~/Downloads/*.m4a
# Mono, 64 kbit/s (≈0.5 MB per minute), volume normalised, silence trimmed at both ends.
set -euo pipefail
mkdir -p public/audio
for f in "$@"; do
  id=$(basename "${f%.*}")
  ffmpeg -loglevel error -y -i "$f" -ac 1 -ar 44100 \
    -af "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-16:TP=-1.5:LRA=11" \
    -codec:a libmp3lame -b:a 64k "public/audio/$id.mp3"
  echo "✓ public/audio/$id.mp3 ($(du -h "public/audio/$id.mp3" | cut -f1))"
done
