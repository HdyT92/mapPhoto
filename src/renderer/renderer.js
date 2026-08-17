(() => {
  const map = L.map('map', { worldCopyJump: true }).setView([20, 0], 2);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  const markerCluster = L.markerClusterGroup({ maxClusterRadius: 50 });
  map.addLayer(markerCluster);

  /** @type {Map<string, {photo: object, marker: L.Marker}>} */
  const photosById = new Map();
  let unlocatedCount = 0;

  const el = {
    openPhotos: document.getElementById('btn-open-photos'),
    openFolder: document.getElementById('btn-open-folder'),
    clear: document.getElementById('btn-clear'),
    stats: document.getElementById('stats'),
    listLocated: document.getElementById('list-located'),
    listUnlocated: document.getElementById('list-unlocated'),
    countLocated: document.getElementById('count-located'),
    countUnlocated: document.getElementById('count-unlocated'),
    dropHint: document.getElementById('drop-hint'),
    loading: document.getElementById('loading'),
    mapWrap: document.getElementById('map-wrap')
  };

  function setLoading(isLoading) {
    el.loading.classList.toggle('hidden', !isLoading);
  }

  function updateStats() {
    const located = photosById.size;
    el.stats.textContent = `${located} photo${located === 1 ? '' : 's'} on map` +
      (unlocatedCount ? ` · ${unlocatedCount} without location` : '');
    el.countLocated.textContent = String(located);
    el.countUnlocated.textContent = String(unlocatedCount);
    el.dropHint.classList.toggle('hidden', located > 0 || unlocatedCount > 0);
  }

  function formatDate(iso) {
    if (!iso) return 'Unknown date';
    try {
      return new Date(iso).toLocaleString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch {
      return 'Unknown date';
    }
  }

  function buildPopupContent(photo) {
    const wrap = document.createElement('div');
    wrap.className = 'popup-card';

    const img = document.createElement('img');
    img.src = photo.thumbnailUrl;
    img.alt = photo.fileName;
    img.loading = 'lazy';
    img.onerror = () => { img.src = photo.fullImageUrl; };
    wrap.appendChild(img);

    const title = document.createElement('div');
    title.className = 'popup-title';
    title.textContent = photo.fileName;
    wrap.appendChild(title);

    const sub = document.createElement('div');
    sub.className = 'popup-sub';
    sub.textContent = `${formatDate(photo.dateTaken)} · ${photo.lat.toFixed(5)}, ${photo.lon.toFixed(5)}`;
    wrap.appendChild(sub);

    const actions = document.createElement('div');
    actions.className = 'popup-actions';

    const openBtn = document.createElement('button');
    openBtn.textContent = 'Open photo';
    openBtn.onclick = () => window.mapPhotoAPI.openFile(photo.filePath);
    actions.appendChild(openBtn);

    const showBtn = document.createElement('button');
    showBtn.textContent = 'Show in folder';
    showBtn.onclick = () => window.mapPhotoAPI.showInFolder(photo.filePath);
    actions.appendChild(showBtn);

    wrap.appendChild(actions);
    return wrap;
  }

  function addLocatedPhoto(photo) {
    if (photosById.has(photo.id)) return;

    const marker = L.marker([photo.lat, photo.lon]);
    marker.bindPopup(() => buildPopupContent(photo));
    markerCluster.addLayer(marker);
    photosById.set(photo.id, { photo, marker });

    const li = document.createElement('li');
    li.className = 'photo-item';
    li.dataset.id = photo.id;
    li.innerHTML = `
      <img class="photo-thumb" src="${photo.thumbnailUrl}" loading="lazy" />
      <div class="photo-meta">
        <span class="photo-name" title="${photo.fileName}">${photo.fileName}</span>
        <span class="photo-date">${formatDate(photo.dateTaken)}</span>
      </div>`;
    li.querySelector('img').onerror = (e) => { e.target.src = photo.fullImageUrl; };
    li.addEventListener('click', () => focusPhoto(photo.id));
    el.listLocated.appendChild(li);
  }

  function addUnlocatedPhoto(photo) {
    unlocatedCount += 1;
    const li = document.createElement('li');
    li.className = 'photo-item';
    li.innerHTML = `
      <img class="photo-thumb" src="${photo.thumbnailUrl || ''}" loading="lazy" />
      <div class="photo-meta">
        <span class="photo-name" title="${photo.fileName}">${photo.fileName}</span>
        <span class="photo-date">${formatDate(photo.dateTaken)}</span>
      </div>`;
    const img = li.querySelector('img');
    img.onerror = () => { img.src = photo.fullImageUrl || ''; };
    li.addEventListener('click', () => window.mapPhotoAPI.openFile(photo.filePath));
    el.listUnlocated.appendChild(li);
  }

  function focusPhoto(id) {
    const entry = photosById.get(id);
    if (!entry) return;
    document.querySelectorAll('.photo-item.active').forEach((n) => n.classList.remove('active'));
    const li = el.listLocated.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (li) li.classList.add('active');

    map.setView(entry.marker.getLatLng(), Math.max(map.getZoom(), 12), { animate: true });
    // Ensure the marker's cluster is spidered open before opening the popup.
    if (markerCluster.hasLayer(entry.marker)) {
      markerCluster.zoomToShowLayer(entry.marker, () => entry.marker.openPopup());
    } else {
      entry.marker.openPopup();
    }
  }

  function fitToMarkers() {
    if (photosById.size === 0) return;
    const bounds = L.latLngBounds(Array.from(photosById.values()).map((e) => e.marker.getLatLng()));
    map.fitBounds(bounds.pad(0.2), { maxZoom: 14 });
  }

  async function ingestFilePaths(filePaths) {
    const candidates = filePaths.filter((p) => !photosById.has(p));
    if (candidates.length === 0) return;

    setLoading(true);
    try {
      const results = await window.mapPhotoAPI.loadMetadata(candidates);
      for (const photo of results) {
        if (photo.hasLocation) {
          addLocatedPhoto(photo);
        } else {
          addUnlocatedPhoto(photo);
        }
      }
      fitToMarkers();
      updateStats();
    } finally {
      setLoading(false);
    }
  }

  el.openPhotos.addEventListener('click', async () => {
    const paths = await window.mapPhotoAPI.selectPhotos();
    if (paths?.length) await ingestFilePaths(paths);
  });

  el.openFolder.addEventListener('click', async () => {
    const result = await window.mapPhotoAPI.selectFolder();
    if (result?.files?.length) await ingestFilePaths(result.files);
  });

  el.clear.addEventListener('click', () => {
    markerCluster.clearLayers();
    photosById.clear();
    unlocatedCount = 0;
    el.listLocated.innerHTML = '';
    el.listUnlocated.innerHTML = '';
    map.setView([20, 0], 2);
    updateStats();
  });

  // Drag & drop support. Electron exposes the real file system path on
  // dropped File objects, so we can hand them straight to the main
  // process for metadata extraction.
  ['dragenter', 'dragover'].forEach((evt) => {
    el.mapWrap.addEventListener(evt, (e) => {
      e.preventDefault();
      document.body.classList.add('map-drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    el.mapWrap.addEventListener(evt, (e) => {
      if (evt === 'drop') e.preventDefault();
      document.body.classList.remove('map-drag-over');
    });
  });
  el.mapWrap.addEventListener('drop', async (e) => {
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files.map((f) => window.mapPhotoAPI.getPathForFile(f)).filter(Boolean);
    if (paths.length) await ingestFilePaths(paths);
  });

  updateStats();
})();
