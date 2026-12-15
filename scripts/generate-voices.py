#!/usr/bin/env python3
"""Generates narration MP3s (public/audio/<id>.mp3) with Microsoft's neural
voices, through the `edge-tts` tool (pip install edge-tts). Synthetic voice:
the site says so in the viewer.

    python3 scripts/generate-voices.py            # new or changed texts only
    python3 scripts/generate-voices.py --force    # regenerate everything generated

public/audio/generated.json records what this script made (id -> voice + text
hash). Files NOT listed there are the team's own recordings (from
studio.html): this script never overwrites them.
"""
import asyncio
import hashlib
import json
import re
import sys
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
AUDIO = ROOT / 'public' / 'audio'
MANIFEST = AUDIO / 'generated.json'

EVENT_VOICE = 'fr-FR-RemyMultilingualNeural'      # a warm male guide
PLACE_VOICE = 'fr-FR-VivienneMultilingualNeural'  # places / postcards
RATE = '-6%'                                      # a little slower: storytelling

ROMAN = {'IIIe': 'troisième', 'XVIe': 'seizième', 'XVIIe': 'dix-septième', 'XVIIIe': 'dix-huitième',
         'XIXe': 'dix-neuvième', 'XXe': 'vingtième', 'XXIe': 'vingt-et-unième'}
ORDINAL = {'1re': 'première', '1er': 'premier', '21e': 'vingt-et-unième'}


def spoken(text):
    """Rewrites what a voice would misread. The screen text is unchanged."""
    t = re.sub(r'(\d{4}) → (\d{4})', r'de \1 à \2', text)
    t = re.sub(r'(\d+)–(\d+) ', r'du \1 au \2 ', t)
    t = t.replace(' – ', ', ').replace('→', 'à')
    t = re.sub(r'−\s?(\d+)\s?°C', r'moins \1 degrés', t)
    for k, v in {**ROMAN, **ORDINAL}.items():
        t = re.sub(rf'\b{k}\b', v, t)
    t = t.replace('«', '').replace('»', '')
    return re.sub(r'\s+', ' ', t).strip()


def script(item):
    parts = [item['title'], item.get('date'), item.get('text')]
    return spoken('. '.join(p.rstrip('.') for p in parts if p) + '.')


async def main(force):
    events = json.loads((ROOT / 'public/data/events.json').read_text())['events']
    places = [f['properties'] for f in
              json.loads((ROOT / 'public/data/postcards.geojson').read_text())['features']]
    AUDIO.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}

    todo = [(e, EVENT_VOICE) for e in events] + [(p, PLACE_VOICE) for p in places]
    made = skipped = kept = 0
    for item, voice in todo:
        out = AUDIO / f"{item['id']}.mp3"
        text = script(item)
        key = hashlib.sha1(f'{voice}|{RATE}|{text}'.encode()).hexdigest()[:12]
        if out.exists() and item['id'] not in manifest:
            kept += 1          # a real recording by the team: leave it alone
            continue
        if not force and manifest.get(item['id'], {}).get('hash') == key and out.exists():
            skipped += 1
            continue
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, voice, rate=RATE).save(str(out))
                break
            except Exception as err:  # network hiccup: retry
                if attempt == 2:
                    raise
                print('  retry', item['id'], err)
                await asyncio.sleep(2)
        manifest[item['id']] = {'voice': voice.split('-')[2].replace('MultilingualNeural', ''), 'hash': key}
        made += 1
        print(f"✓ {item['id']}")

    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=1, sort_keys=True))
    print(f'{made} generated, {skipped} unchanged, {kept} team recordings kept')


if __name__ == '__main__':
    asyncio.run(main('--force' in sys.argv))
