const $ = (id) => document.getElementById(id);
const MAX_UPLOAD = 5.8 * 1024 * 1024;
const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
const VIDEO_TYPES = 'video/mp4,video/webm';

export function createMediaEditor({ layout, isCard, api, run, changed, report, usedFiles }) {
  const library = $('media-library');
  let picker;
  let catalog = [];
  let libraryError = '';

  function showLibraryResults() {
    const query = $('library-search').value.trim().toLowerCase();
    const used = usedFiles();
    const files = catalog.filter((file) => file.kind === picker.kind
      && (!$('library-unused').checked || !used.has(file.src))
      && `${file.name} ${file.src} ${used.get(file.src)?.name ?? ''}`.toLowerCase().includes(query));
    $('library-status').textContent = [libraryError, files.length ? `${files.length} fichier(s)` : 'Aucun fichier correspondant.'].filter(Boolean).join(' ');
    $('library-results').replaceChildren(...files.map((file) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'library-file ghost';
      if (file.kind === 'photo') {
        const image = document.createElement('img');
        image.src = file.src;
        image.alt = '';
        image.loading = 'lazy';
        button.append(image);
      }
      const title = document.createElement('span');
      title.textContent = used.get(file.src)?.name || file.name;
      button.append(title);
      const state = document.createElement('small');
      state.textContent = used.has(file.src) ? 'Déjà utilisé' : 'Disponible';
      button.append(state);
      button.addEventListener('click', () => {
        library.close();
        picker.select(file.src);
      });
      return button;
    }));
  }

  async function pick(kind, select) {
    const request = { kind, select };
    picker = request;
    catalog = [];
    libraryError = '';
    $('library-title').textContent = kind === 'photo' ? 'Choisir une photo' : 'Choisir une vidéo';
    $('library-search').value = '';
    $('library-unused').checked = true;
    $('library-status').textContent = 'Chargement des fichiers…';
    $('library-results').replaceChildren();
    library.showModal();
    $('library-search').focus();
    const [bundled, uploads] = await Promise.allSettled([
      fetch('/data/media-library.json').then((response) => response.json()),
      api('/api/media').then((data) => data.files),
    ]);
    if (picker !== request || !library.open) return;
    const all = new Map([...usedFiles()].map(([src, file]) => [src, {
      src, name: file.name || src.split('/').at(-1), kind: file.kind,
    }]));
    for (const result of [bundled, uploads]) {
      if (result.status !== 'fulfilled' || !Array.isArray(result.value)) {
        libraryError = 'Une partie de la médiathèque est indisponible.';
        continue;
      }
      result.value.forEach((file) => all.set(file.src, file));
    }
    catalog = [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
    showLibraryResults();
  }

  $('close-library').addEventListener('click', () => library.close());
  $('library-search').addEventListener('input', showLibraryResults);
  $('library-unused').addEventListener('change', showLibraryResults);

  async function upload(file, kind) {
    report(kind === 'photo' ? 'Import de la photo…' : 'Import de la vidéo…');
    let body = file;
    let type = file.type || (/\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4');
    if (kind === 'photo') {
      body = await resizePhoto(file);
      type = 'image/jpeg';
    }
    if (body.size > MAX_UPLOAD) throw new Error('Ce fichier dépasse la limite de 5,8 Mo. Utilisez un lien vers le fichier ou réduisez sa taille.');
    const name = file.name.replace(/\.[^.]+$/, '').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9-]+/gi, '-');
    const result = await api('/api/media', { method: 'POST', headers: { 'content-type': type, 'x-media-name': name }, body });
    return result.src;
  }

  function bindFile(input, kind, select) {
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      run(async () => {
        select(await upload(file, kind));
        report('Fichier prêt. Enregistrez la fiche pour le publier.');
      }, true);
    });
  }

  function renderSlot(container, image, set, { photoOnly = false, annex = false, order, promote } = {}) {
    const card = document.createElement('div');
    card.className = image ? 'media-slot media-slot-filled' : 'media-slot';
    card.innerHTML = `
      <div class="media-slot-actions">
        <button type="button" class="ghost" data-pick="photo">Choisir une photo</button>
        <label class="file-button">Importer une photo <input data-file="photo" class="file-input" type="file" accept="${PHOTO_TYPES}" /></label>
        ${image ? '<button type="button" class="danger" data-detach>Désassocier</button>' : '<button type="button" class="ghost" data-address>Utiliser un lien</button>'}
        ${promote ? '<button type="button" class="ghost" data-promote>Définir comme principale</button>' : ''}
        ${order ? '<button type="button" class="ghost" data-move="up" aria-label="Monter l’annexe">↑</button><button type="button" class="ghost" data-move="down" aria-label="Descendre l’annexe">↓</button>' : ''}
      </div>`;
    const selectPhoto = (src) => {
      const next = { ...image, src };
      if (image?.src && src !== image.src) {
        delete next.video;
        delete next.ai;
      }
      set(next);
      changed();
      render();
    };
    card.querySelector('[data-pick=photo]').onclick = () => pick('photo', selectPhoto);
    bindFile(card.querySelector('[data-file=photo]'), 'photo', selectPhoto);
    card.querySelector('[data-address]')?.addEventListener('click', () => {
      const owner = photoOnly ? container.closest('.slot-comparison')?.parentElement : null;
      const parent = owner?.parentElement;
      const slot = parent && [...parent.children].indexOf(owner);
      selectPhoto('');
      const updated = parent ? parent.children[slot]?.querySelector('.after-media') : container;
      updated?.querySelector('[data-photo-src]')?.focus();
    });
    card.querySelector('[data-detach]')?.addEventListener('click', () => {
      set(undefined);
      changed();
      render();
    });
    card.querySelector('[data-promote]')?.addEventListener('click', promote);
    if (order) {
      for (const [direction, button] of [...card.querySelectorAll('[data-move]')].entries()) {
        button.disabled = !order[direction];
        button.onclick = order[direction];
      }
    }
    container.append(card);
    if (!image) return;

    const fields = document.createElement('div');
    fields.className = 'media-slot-fields';
    fields.innerHTML = `
      <img alt="Aperçu de la photo" class="slot-preview" ${image.src ? '' : 'hidden'} />
      <div class="slot-fields">
        <label>Adresse de la photo <input data-photo-src maxlength="2000" ${image.video?.src && !image.src ? '' : 'required'} /></label>
        <div class="row">
          <label>Légende <input data-field="caption" maxlength="300" /></label>
          <label>Année <input data-field="year" type="number" step="1" /></label>
        </div>
        <label>Description <textarea data-field="desc" rows="2" maxlength="2000"></textarea></label>
        <details>
          <summary>Crédits et référence</summary>
          <label>Cote <input data-field="cote" maxlength="60" /></label>
          <label>Crédit <input data-field="credit" maxlength="500" /></label>
          <label>Lien vers l’original <input data-field="url" type="url" maxlength="2000" /></label>
          <label class="check"><input data-field="approx" type="checkbox" /> Année approximative</label>
        </details>
        ${!photoOnly && (!isCard() || annex) ? `<label class="check"><input data-field="hidden" type="checkbox" /> ${annex ? 'Masquer cette annexe' : 'Masquer cette photo'}</label>` : ''}
      </div>`;
    const preview = fields.querySelector('img');
    if (image.src) preview.src = image.src;
    const address = fields.querySelector('[data-photo-src]');
    const initialAddress = image.src ?? '';
    address.value = initialAddress;
    address.addEventListener('input', () => { image.src = address.value.trim(); });
    address.addEventListener('change', () => {
      if (image.video && initialAddress && initialAddress !== image.src) {
        delete image.video;
        delete image.ai;
        selectPhoto(image.src);
        report('La vidéo de l’ancienne photo reste disponible dans la médiathèque.');
      } else {
        preview.hidden = !image.src;
        if (image.src) preview.src = image.src;
        const videoOptions = card.querySelector('.slot-video');
        if (videoOptions) videoOptions.hidden = !image.src && !image.video;
        const comparison = card.querySelector('.slot-comparison');
        if (comparison) comparison.hidden = !image.src;
      }
    });
    bindFields(fields, image);
    card.append(fields);
    if (!photoOnly) {
      renderVideo(card, image);
      renderComparison(card, image);
    }
  }

  function renderComparison(card, image) {
    const panel = document.createElement('details');
    panel.className = 'slot-comparison';
    panel.hidden = !image.src;
    panel.open = !!image.after;
    panel.innerHTML = `<summary>Avant / Après${image.after ? ' · photo après ajoutée' : ''}</summary>
      <p class="hint">La photo ci-dessus sert de photo avant.</p>
      <div class="after-media"></div>
      ${image.after ? '<label class="check"><input type="checkbox" /> Afficher ce comparatif sur le site</label>' : ''}`;
    renderSlot(panel.querySelector('.after-media'), image.after, (after) => { image.after = after; }, { photoOnly: true });
    const enabled = panel.querySelector('input[type=checkbox]:not([data-field])');
    if (enabled) {
      enabled.checked = image.comparisonEnabled !== false;
      enabled.onchange = () => { image.comparisonEnabled = enabled.checked ? undefined : false; changed(); };
    }
    card.append(panel);
  }

  function renderVideo(card, image) {
    const panel = document.createElement('details');
    panel.className = 'slot-video';
    panel.open = !!image.video;
    panel.hidden = !image.src && !image.video;
    panel.innerHTML = `<summary>Vidéo associée${image.video ? ' · ajoutée' : ''}</summary>
      <div class="media-slot-actions">
        <button type="button" class="ghost" data-pick="video">Choisir une vidéo</button>
        <label class="file-button">Importer une vidéo <input type="file" class="file-input" accept="${VIDEO_TYPES}" /></label>
        ${image.video ? '<button type="button" class="danger" data-detach-video>Désassocier la vidéo</button>' : '<button type="button" class="ghost" data-video-address>Utiliser un lien</button>'}
      </div>`;
    function selectVideo(src) {
      if (!image.src && !image.video?.src) {
        report('Choisissez d’abord la photo associée à la vidéo.', true);
        return;
      }
      image.video = { ...image.video, src };
      changed();
      render();
    }
    panel.querySelector('[data-pick=video]').onclick = () => pick('video', selectVideo);
    bindFile(panel.querySelector('input[type=file]'), 'video', selectVideo);
    panel.querySelector('[data-video-address]')?.addEventListener('click', () => {
      const container = card.parentElement;
      const index = [...container.children].indexOf(card);
      selectVideo('');
      container.children[index]?.querySelector('[data-field=src]')?.focus();
    });
    panel.querySelector('[data-detach-video]')?.addEventListener('click', () => {
      if (!image.src) {
        card.querySelector('[data-detach]').click();
        return;
      }
      delete image.video;
      delete image.ai;
      changed();
      render();
    });
    if (image.video) {
      const settings = document.createElement('div');
      settings.className = 'slot-video-settings';
      settings.innerHTML = `<video controls playsinline preload="none"></video>
        <label>Adresse de la vidéo <input data-field="src" required maxlength="2000" /></label>
        <div class="row">
          <label>Début (s) <input data-field="start" type="number" min="0" step="any" /></label>
          <label>Fin (s) <input data-field="end" type="number" min="0" step="any" /></label>
          <label>Lectures <input data-field="repeat" type="number" min="1" step="1" /></label>
        </div>`;
      const video = settings.querySelector('video');
      const refresh = () => {
        video.hidden = !image.video.src;
        if (image.video.src) video.src = image.video.src;
        if (image.src) video.poster = image.src;
      };
      refresh();
      bindFields(settings, image.video);
      settings.querySelector('[data-field=src]').addEventListener('change', refresh);
      const label = document.createElement('label');
      label.className = 'check';
      const ai = document.createElement('input');
      ai.type = 'checkbox';
      ai.checked = !!image.ai;
      ai.onchange = () => { image.ai = ai.checked || undefined; changed(); };
      label.append(ai, ' Animation IA');
      settings.append(label);
      panel.append(settings);
    }
    card.append(panel);
  }

  function render() {
    const media = layout();
    for (const id of ['primary-media', 'annex-media']) $(id).replaceChildren();
    renderSlot($('primary-media'), media.main, (image) => { media.main = image; });
    media.annexes.forEach((image, index) => {
      const move = (offset) => {
        const neighbor = index + offset;
        [media.annexes[index], media.annexes[neighbor]] = [media.annexes[neighbor], media.annexes[index]];
        changed();
        render();
      };
      renderSlot($('annex-media'), image, (next) => {
        if (next) media.annexes[index] = next;
        else media.annexes.splice(index, 1);
      }, {
        annex: true,
        order: [index > 0 && (() => move(-1)), index < media.annexes.length - 1 && (() => move(1))],
        promote: image.src && (() => {
          const previous = media.main;
          media.main = image;
          media.annexes.splice(index, 1, ...(previous ? [previous] : []));
          changed();
          render();
        }),
      });
    });
  }

  $('add-annex').addEventListener('click', () => {
    if (layout().annexes.length >= 40) {
      report('40 annexes maximum par fiche.', true);
      return;
    }
    layout().annexes.push({});
    changed();
    render();
    $('annex-media').lastElementChild.querySelector('[data-pick=photo]').focus();
  });

  return { render };
}

function bindFields(container, values) {
  container.querySelectorAll('[data-field]').forEach((input) => {
    const key = input.dataset.field;
    if (input.type === 'checkbox') {
      input.checked = !!values[key];
      input.addEventListener('change', () => { values[key] = input.checked || undefined; });
    } else {
      input.value = values[key] ?? '';
      input.addEventListener('input', () => {
        const text = input.value.trim();
        values[key] = text === '' ? undefined : (input.type === 'number' ? input.valueAsNumber : text);
      });
    }
  });
}

async function resizePhoto(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Impossible de préparer cette image.')), 'image/jpeg', 0.86);
  });
}
