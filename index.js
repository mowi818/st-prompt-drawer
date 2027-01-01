(() => {
  if (document.getElementById('pd-drawer-fab')) return;

  const STORAGE_URL = 'pd_drawer_api_url';
  const STORAGE_CACHE = 'pd_drawer_cache_v3';
  const STORAGE_IMG = 'pd_drawer_show_img';
  const STORAGE_ENABLED = 'pd_drawer_fab_enabled';
  const TAB_ORDER = ['artists', 'prompts', 'negatives', 'combos'];
  const LABEL_MAP = {
    artists: '画师串',
    prompts: '单独提示词',
    negatives: '负面词',
    combos: '搭配存档',
  };

  let collections = {};
  let artistMap = {};
  let negativeMap = {};
  let combosByArtist = {};
  let copyPayloads = [];
  let lightboxPayloads = [];
  let activeLbActions = [];
  let activeCat = '';
  let activeTag = '全部';
  let searchText = '';
  let showImages = localStorage.getItem(STORAGE_IMG) !== '0';
  let fabEnabled = localStorage.getItem(STORAGE_ENABLED) !== '0';
  let clearTimer = null;

  const escapeHtml = (s = '') =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const parseTags = (raw) => {
    if (Array.isArray(raw)) return raw.map((t) => String(t).trim()).filter(Boolean);
    if (!raw) return [];
    return String(raw).split(/[,，、;；]+/).map((t) => t.trim()).filter(Boolean);
  };

  const joinPrompts = (a = '', b = '') => {
    const sa = String(a).trim();
    const sb = String(b).trim();
    if (!sa) return sb;
    if (!sb) return sa;
    return /[,，]$/.test(sa) ? `${sa}\n${sb}` : `${sa},\n${sb}`;
  };

  function buildImageUrl(filename) {
    if (!filename) return '';
    if (/^https?:\/\//i.test(filename)) return filename;
    const apiUrl = (localStorage.getItem(STORAGE_URL) || '').trim();
    if (!apiUrl) return '';
    try {
      const base = new URL(apiUrl);
      if (filename.startsWith('/')) return `${base.origin}${filename}`;
      return `${base.origin}/api/images/${encodeURIComponent(filename)}`;
    } catch (_) {
      return '';
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
    return ok;
  }

  function normalizeData(json) {
    const out = {};
    if (!json || typeof json !== 'object') return out;
    const keys = [
      ...TAB_ORDER.filter((k) => Array.isArray(json[k])),
      ...Object.keys(json).filter((k) => !TAB_ORDER.includes(k) && Array.isArray(json[k])),
    ];
    keys.forEach((k) => {
      if (json[k].every((x) => x && typeof x === 'object')) {
        out[k] = json[k];
      }
    });
    return out;
  }

  function buildMaps() {
    artistMap = {};
    negativeMap = {};
    combosByArtist = {};
    (collections.artists || []).forEach((a) => { if (a.id) artistMap[a.id] = a; });
    (collections.negatives || []).forEach((n) => { if (n.id) negativeMap[n.id] = n; });
    (collections.combos || []).forEach((c) => {
      if (!c.artist_id) return;
      if (!combosByArtist[c.artist_id]) combosByArtist[c.artist_id] = [];
      combosByArtist[c.artist_id].push(c);
    });
    Object.values(combosByArtist).forEach((arr) => {
      arr.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    });
  }

  const fab = document.createElement('div');
  fab.id = 'pd-drawer-fab';
  fab.textContent = '画师串';

  const mask = document.createElement('div');
  mask.id = 'pd-drawer-mask';

  const panel = document.createElement('div');
  panel.id = 'pd-drawer-panel';
  panel.innerHTML = `
    <div class="pd-header">
      <span class="pd-header-title">随身词库</span>
      <div class="pd-header-actions">
        <button class="pd-btn" id="pd-toggle-img"></button>
        <button class="pd-btn" id="pd-refresh">刷新</button>
        <button class="pd-btn" id="pd-toggle-cfg">地址</button>
        <button class="pd-btn" id="pd-close">关闭</button>
      </div>
    </div>
    <div class="pd-settings" id="pd-cfg-bar">
      <input class="pd-input" id="pd-url-input" placeholder="填入你的 /api/data 完整网址" />
      <button class="pd-btn primary" id="pd-save-url">保存</button>
    </div>
    <div class="pd-controls">
      <input class="pd-input" id="pd-search" placeholder="搜标题 / 画师名 / 提示词 / 备注..." />
      <div class="pd-tabs" id="pd-tabs"></div>
      <div class="pd-tags" id="pd-tags"></div>
    </div>
    <div class="pd-list" id="pd-list">
      <div class="pd-status">点右上角「地址」填入你的网站数据链接</div>
    </div>
  `;

  const lightbox = document.createElement('div');
  lightbox.id = 'pd-lightbox';
  lightbox.innerHTML = `
    <div class="pd-lb-header">
      <div>
        <div class="pd-lb-title" id="pd-lb-title"></div>
        <div class="pd-lb-sub" id="pd-lb-sub"></div>
      </div>
      <button class="pd-btn" id="pd-lb-close">关闭</button>
    </div>
    <div class="pd-lb-img-wrap" id="pd-lb-img-wrap"></div>
    <div class="pd-lb-actions" id="pd-lb-actions"></div>
  `;

  document.body.append(fab, mask, panel, lightbox);

  const toggleImgBtn = panel.querySelector('#pd-toggle-img');
  const urlInput = panel.querySelector('#pd-url-input');
  const cfgBar = panel.querySelector('#pd-cfg-bar');
  const searchInput = panel.querySelector('#pd-search');
  const tabsEl = panel.querySelector('#pd-tabs');
  const tagsEl = panel.querySelector('#pd-tags');
  const listEl = panel.querySelector('#pd-list');
  const lbTitleEl = lightbox.querySelector('#pd-lb-title');
  const lbSubEl = lightbox.querySelector('#pd-lb-sub');
  const lbImgWrap = lightbox.querySelector('#pd-lb-img-wrap');
  const lbActionsEl = lightbox.querySelector('#pd-lb-actions');

  urlInput.value = localStorage.getItem(STORAGE_URL) || '';

  function syncImgToggleLabel() {
    toggleImgBtn.textContent = showImages ? '看图：开' : '看图：关';
    toggleImgBtn.classList.toggle('primary', showImages);
  }
  syncImgToggleLabel();

  function makeCopyBtn(label, text, primary = false) {
    const cid = copyPayloads.length;
    copyPayloads.push(text || '');
    return `<button class="pd-btn pd-copy-btn ${primary ? 'primary' : ''}" data-cid="${cid}">${escapeHtml(label)}</button>`;
  }

  function makeThumbHtml(imgName, badgeText, lbInfo) {
    const url = buildImageUrl(imgName);
    if (!url) return '';
    const lid = lightboxPayloads.length;
    lightboxPayloads.push({ ...lbInfo, imgUrl: url });
    return `
      <button class="pd-thumb" data-lid="${lid}" type="button" title="点击查看大图">
        <img src="${escapeHtml(url)}" loading="lazy" decoding="async" alt="" />
        ${badgeText ? `<span class="pd-thumb-badge">${escapeHtml(badgeText)}</span>` : ''}
      </button>
    `;
  }

  function openLightbox(lid) {
    const info = lightboxPayloads[lid];
    if (!info) return;
    lbTitleEl.textContent = info.title || '';
    lbSubEl.textContent = info.subtitle || '';
    lbImgWrap.innerHTML = `<img src="${escapeHtml(info.imgUrl)}" decoding="async" alt="" />`;
    activeLbActions = info.actions || [];
    lbActionsEl.innerHTML = activeLbActions
      .map((act, idx) => `<button class="pd-btn pd-lb-copy ${act.primary ? 'primary' : ''}" data-aid="${idx}">${escapeHtml(act.label)}</button>`)
      .join('');
    lightbox.classList.add('open');
  }

  function closeLightbox() {
    lightbox.classList.remove('open');
    lbImgWrap.innerHTML = '';
    lbActionsEl.innerHTML = '';
    activeLbActions = [];
  }

  function render() {
    copyPayloads = [];
    lightboxPayloads = [];
    const cats = Object.keys(collections).filter((c) => collections[c].length > 0);
    if (!cats.length) {
      tabsEl.innerHTML = '';
      tagsEl.innerHTML = '';
      const hasUrl = Boolean((localStorage.getItem(STORAGE_URL) || '').trim());
      listEl.innerHTML = hasUrl
        ? '<div class="pd-status">暂无数据，点右上角「刷新」试试</div>'
        : '<div class="pd-status">先在上方填入你的网站数据地址并点「保存」</div>';
      return;
    }
    if (!activeCat || !collections[activeCat]) activeCat = cats[0];

    tabsEl.innerHTML = cats
      .map((c) => `<button class="pd-chip ${c === activeCat ? 'active' : ''}" data-cat="${escapeHtml(c)}">${escapeHtml(LABEL_MAP[c] || c)} (${collections[c].length})</button>`)
      .join('');

    const items = [...(collections[activeCat] || [])].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));

    const tagSet = new Set(['全部']);
    items.forEach((it) => parseTags(it.tags).forEach((t) => tagSet.add(t)));
    if (!tagSet.has(activeTag)) activeTag = '全部';
    tagsEl.innerHTML = tagSet.size > 1
      ? [...tagSet].map((t) => `<button class="pd-chip ${t === activeTag ? 'active' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')
      : '';

    const kw = searchText.trim().toLowerCase();
    const filtered = items.filter((it) => {
      const itemTags = parseTags(it.tags);
      if (activeTag !== '全部' && !itemTags.includes(activeTag)) return false;
      if (!kw) return true;
      const linkedArtist = it.artist_id ? artistMap[it.artist_id] : null;
      const linkedNeg = it.negative_id ? negativeMap[it.negative_id] : null;
      const hay = [
        it.title,
        it.prompt,
        it.extra_prompt,
        it.note,
        itemTags.join(' '),
        linkedArtist?.title,
        linkedNeg?.title,
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(kw);
    });

    if (!filtered.length) {
      listEl.innerHTML = '<div class="pd-status">没有找到匹配的条目</div>';
      return;
    }

    listEl.innerHTML = filtered.map((it) => {
      const isArtist = activeCat === 'artists';
      const isCombo = activeCat === 'combos';
      const mainText = isCombo ? (it.extra_prompt || '') : (it.prompt || '');
      const linkedArtist = it.artist_id ? artistMap[it.artist_id] : null;
      const linkedNeg = it.negative_id ? negativeMap[it.negative_id] : null;
      const tags = parseTags(it.tags);
      const title = it.title || '未命名';

      const buttons = [];
      if (isCombo) {
        if (linkedArtist) {
          buttons.push(makeCopyBtn('画师+词', joinPrompts(linkedArtist.prompt, mainText), true));
          buttons.push(makeCopyBtn('仅搭配词', mainText));
        } else {
          buttons.push(makeCopyBtn('复制词', mainText, true));
        }
        if (linkedNeg) {
          buttons.push(makeCopyBtn('复制负面', linkedNeg.prompt));
        }
      } else {
        buttons.push(makeCopyBtn('复制', mainText, true));
        if (linkedArtist) {
          buttons.push(makeCopyBtn('画师+词', joinPrompts(linkedArtist.prompt, mainText)));
        }
      }

      const badges = [
        ...tags.map((t) => `<span class="pd-mini-tag">${escapeHtml(t)}</span>`),
        linkedArtist ? `<span class="pd-mini-tag link">画师：${escapeHtml(linkedArtist.title)}</span>` : '',
        linkedNeg ? `<span class="pd-mini-tag link">负面：${escapeHtml(linkedNeg.title)}</span>` : '',
      ].filter(Boolean);

      const thumbHtmlList = [];
      if (showImages) {
        if (isArtist) {
          const childCombos = combosByArtist[it.id] || [];
          childCombos.forEach((cmb) => {
            const cNeg = cmb.negative_id ? negativeMap[cmb.negative_id] : null;
            const lbActs = [{ label: '复制画师串', text: it.prompt || '', primary: true }];
            if (cmb.extra_prompt) {
              lbActs.push({ label: '画师+搭配', text: joinPrompts(it.prompt, cmb.extra_prompt) });
              lbActs.push({ label: '仅搭配词', text: cmb.extra_prompt });
            }
            if (cNeg) {
              lbActs.push({ label: '复制负面', text: cNeg.prompt || '' });
            }
            const cImgs = Array.isArray(cmb.images) ? cmb.images : [];
            cImgs.forEach((img) => {
              const html = makeThumbHtml(img, cmb.title || '例图', {
                title: cmb.title ? `${title} · ${cmb.title}` : title,
                subtitle: cNeg ? `负面词：${cNeg.title}` : '',
                actions: lbActs,
              });
              if (html) thumbHtmlList.push(html);
            });
          });
        } else if (Array.isArray(it.images) && it.images.length) {
          const lbActs = [];
          if (isCombo) {
            if (linkedArtist) {
              lbActs.push({ label: '画师+词', text: joinPrompts(linkedArtist.prompt, mainText), primary: true });
              lbActs.push({ label: '仅搭配词', text: mainText });
            } else {
              lbActs.push({ label: '复制词', text: mainText, primary: true });
            }
            if (linkedNeg) lbActs.push({ label: '复制负面', text: linkedNeg.prompt || '' });
          } else {
            lbActs.push({ label: '复制', text: mainText, primary: true });
            if (linkedArtist) lbActs.push({ label: '画师+词', text: joinPrompts(linkedArtist.prompt, mainText) });
          }
          it.images.forEach((img) => {
            const html = makeThumbHtml(img, '', {
              title: linkedArtist && isCombo ? `${linkedArtist.title} · ${title}` : title,
              subtitle: linkedNeg ? `负面词：${linkedNeg.title}` : '',
              actions: lbActs,
            });
            if (html) thumbHtmlList.push(html);
          });
        }
      }

      return `
        <div class="pd-card">
          <div class="pd-card-top">
            <span class="pd-card-title">${escapeHtml(title)}</span>
            <div class="pd-card-actions">${buttons.join('')}</div>
          </div>
          ${badges.length ? `<div class="pd-card-meta">${badges.join('')}</div>` : ''}
          ${it.note ? `<div class="pd-card-note">${escapeHtml(it.note)}</div>` : ''}
          ${mainText ? `<div class="pd-card-prompt" title="点一下展开或收起">${escapeHtml(mainText)}</div>` : ''}
          ${thumbHtmlList.length ? `<div class="pd-thumbs">${thumbHtmlList.join('')}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  async function fetchData(silent = false) {
    const url = (localStorage.getItem(STORAGE_URL) || '').trim();
    if (!url) {
      cfgBar.classList.add('open');
      render();
      return;
    }
    if (!silent) listEl.innerHTML = '<div class="pd-status">正在拉取最新词库...</div>';
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      collections = normalizeData(json);
      buildMaps();
      localStorage.setItem(STORAGE_CACHE, JSON.stringify(collections));
      if (panel.classList.contains('open')) render();
    } catch (err) {
      if (!Object.keys(collections).length) {
        listEl.innerHTML = `<div class="pd-status">拉取失败：${escapeHtml(err.message)}<br/>请检查地址及跨域放行规则</div>`;
      }
    }
  }

  const openDrawer = () => {
    clearTimeout(clearTimer);
    mask.classList.add('open');
    panel.classList.add('open');
    const url = (localStorage.getItem(STORAGE_URL) || '').trim();
    if (!url) {
      cfgBar.classList.add('open');
      render();
      return;
    }
    if (!Object.keys(collections).length) {
      const cached = localStorage.getItem(STORAGE_CACHE);
      if (cached) {
        try {
          collections = JSON.parse(cached);
          buildMaps();
          render();
        } catch (_) {}
      }
      fetchData(Boolean(cached));
    } else {
      render();
    }
  };

  const closeDrawer = () => {
    closeLightbox();
    mask.classList.remove('open');
    panel.classList.remove('open');
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      if (!panel.classList.contains('open')) {
        listEl.innerHTML = '';
        copyPayloads = [];
        lightboxPayloads = [];
      }
    }, 240);
  };

  function applyFabVisibility() {
    fab.classList.toggle('pd-hidden', !fabEnabled);
    if (!fabEnabled && panel.classList.contains('open')) {
      closeDrawer();
    }
    const chk = document.getElementById('pd-ext-enable');
    const st = document.getElementById('pd-ext-status');
    if (chk) chk.checked = fabEnabled;
    if (st) st.textContent = fabEnabled ? '右侧悬浮条已开启' : '右侧悬浮条已关闭';
  }

  function mountExtSettings() {
    if (document.getElementById('pd-ext-settings')) return true;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return false;

    const wrap = document.createElement('div');
    wrap.id = 'pd-ext-settings';
    wrap.innerHTML = `
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>随身词库抽屉</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <label class="checkbox_label" for="pd-ext-enable">
            <input type="checkbox" id="pd-ext-enable" />
            <span>启用右侧「画师串」悬浮条</span>
          </label>
          <div class="pd-ext-status" id="pd-ext-status"></div>
          <div class="menu_button pd-ext-btn" id="pd-ext-open-drawer">打开随身词库抽屉</div>
          <small class="pd-ext-tip">关闭后隐藏右侧悬浮条并释放列表图片内存；保留数据地址与缓存。开关即时生效，无需刷新。</small>
        </div>
      </div>
    `;
    host.appendChild(wrap);

    const chk = wrap.querySelector('#pd-ext-enable');
    chk.addEventListener('change', () => {
      fabEnabled = chk.checked;
      localStorage.setItem(STORAGE_ENABLED, fabEnabled ? '1' : '0');
      applyFabVisibility();
    });

    wrap.querySelector('#pd-ext-open-drawer').addEventListener('click', openDrawer);

    applyFabVisibility();
    return true;
  }

  applyFabVisibility();
  if (!mountExtSettings()) {
    const observer = new MutationObserver(() => {
      if (mountExtSettings()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 20000);
  }

  fab.addEventListener('click', openDrawer);
  mask.addEventListener('click', closeDrawer);
  panel.querySelector('#pd-close').addEventListener('click', closeDrawer);
  panel.querySelector('#pd-refresh').addEventListener('click', () => fetchData(false));
  panel.querySelector('#pd-toggle-cfg').addEventListener('click', () => cfgBar.classList.toggle('open'));
  toggleImgBtn.addEventListener('click', () => {
    showImages = !showImages;
    localStorage.setItem(STORAGE_IMG, showImages ? '1' : '0');
    syncImgToggleLabel();
    render();
  });
  panel.querySelector('#pd-save-url').addEventListener('click', () => {
    const val = urlInput.value.trim();
    localStorage.setItem(STORAGE_URL, val);
    cfgBar.classList.remove('open');
    fetchData(false);
  });

  searchInput.addEventListener('input', (e) => {
    searchText = e.target.value;
    render();
  });
  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    activeCat = btn.dataset.cat;
    activeTag = '全部';
    render();
  });
  tagsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tag]');
    if (!btn) return;
    activeTag = btn.dataset.tag;
    render();
  });

  listEl.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('.pd-copy-btn');
    if (copyBtn) {
      const ok = await copyText(copyPayloads[Number(copyBtn.dataset.cid)] || '');
      const old = copyBtn.textContent;
      copyBtn.textContent = ok ? '已复制' : '失败';
      setTimeout(() => { copyBtn.textContent = old; }, 1200);
      return;
    }
    const thumbBtn = e.target.closest('.pd-thumb');
    if (thumbBtn) {
      openLightbox(Number(thumbBtn.dataset.lid));
      return;
    }
    const promptBox = e.target.closest('.pd-card-prompt');
    if (promptBox) promptBox.classList.toggle('expanded');
  });

  listEl.addEventListener('error', (e) => {
    if (e.target && e.target.tagName === 'IMG') {
      e.target.classList.add('pd-img-broken');
    }
  }, true);

  lightbox.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('.pd-lb-copy');
    if (copyBtn) {
      const act = activeLbActions[Number(copyBtn.dataset.aid)];
      const ok = await copyText(act ? act.text : '');
      const old = copyBtn.textContent;
      copyBtn.textContent = ok ? '已复制' : '失败';
      setTimeout(() => { copyBtn.textContent = old; }, 1200);
      return;
    }
    if (e.target === lightbox || e.target === lbImgWrap || e.target.closest('#pd-lb-close')) {
      closeLightbox();
    }
  });
})();
