(() => {
  if (document.getElementById('mowi-drawer-fab')) return;

  const STORAGE_URL = 'mowi_drawer_api_url';
  const STORAGE_CACHE = 'mowi_drawer_cache_v2';
  const TAB_ORDER = ['artists', 'prompts', 'negatives', 'combos'];
  const LABEL_MAP = {
    artists: '画师串',
    prompts: '提示词',
    negatives: '负面词',
    combos: '搭配存档',
  };

  let collections = {};
  let artistMap = {};
  let negativeMap = {};
  let copyPayloads = [];
  let activeCat = '';
  let activeTag = '全部';
  let searchText = '';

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
    (collections.artists || []).forEach((a) => { if (a.id) artistMap[a.id] = a; });
    (collections.negatives || []).forEach((n) => { if (n.id) negativeMap[n.id] = n; });
  }

  const fab = document.createElement('div');
  fab.id = 'mowi-drawer-fab';
  fab.textContent = '画师串';

  const mask = document.createElement('div');
  mask.id = 'mowi-drawer-mask';

  const panel = document.createElement('div');
  panel.id = 'mowi-drawer-panel';
  panel.innerHTML = `
    <div class="mowi-header">
      <span class="mowi-header-title">随身词库</span>
      <div class="mowi-header-actions">
        <button class="mowi-btn" id="mowi-refresh">刷新</button>
        <button class="mowi-btn" id="mowi-toggle-cfg">地址</button>
        <button class="mowi-btn" id="mowi-close">关闭</button>
      </div>
    </div>
    <div class="mowi-settings" id="mowi-cfg-bar">
      <input class="mowi-input" id="mowi-url-input" placeholder="填入你的 /api/data 完整网址" />
      <button class="mowi-btn primary" id="mowi-save-url">保存</button>
    </div>
    <div class="mowi-controls">
      <input class="mowi-input" id="mowi-search" placeholder="搜标题 / 画师名 / 提示词 / 备注..." />
      <div class="mowi-tabs" id="mowi-tabs"></div>
      <div class="mowi-tags" id="mowi-tags"></div>
    </div>
    <div class="mowi-list" id="mowi-list">
      <div class="mowi-status">点右上角「地址」填入你的网站数据链接</div>
    </div>
  `;

  document.body.append(fab, mask, panel);

  const urlInput = panel.querySelector('#mowi-url-input');
  const cfgBar = panel.querySelector('#mowi-cfg-bar');
  const searchInput = panel.querySelector('#mowi-search');
  const tabsEl = panel.querySelector('#mowi-tabs');
  const tagsEl = panel.querySelector('#mowi-tags');
  const listEl = panel.querySelector('#mowi-list');

  urlInput.value = localStorage.getItem(STORAGE_URL) || '';

  function makeCopyBtn(label, text, primary = false) {
    const cid = copyPayloads.length;
    copyPayloads.push(text || '');
    return `<button class="mowi-btn mowi-copy-btn ${primary ? 'primary' : ''}" data-cid="${cid}">${escapeHtml(label)}</button>`;
  }

  function render() {
    copyPayloads = [];
    const cats = Object.keys(collections).filter((c) => collections[c].length > 0);
    if (!cats.length) {
      tabsEl.innerHTML = '';
      tagsEl.innerHTML = '';
      const hasUrl = Boolean((localStorage.getItem(STORAGE_URL) || '').trim());
      listEl.innerHTML = hasUrl
        ? '<div class="mowi-status">暂无数据，点右上角「刷新」试试</div>'
        : '<div class="mowi-status">先在上方填入你的网站数据地址并点「保存」</div>';
      return;
    }
    if (!activeCat || !collections[activeCat]) activeCat = cats[0];

    tabsEl.innerHTML = cats
      .map((c) => `<button class="mowi-chip ${c === activeCat ? 'active' : ''}" data-cat="${escapeHtml(c)}">${escapeHtml(LABEL_MAP[c] || c)} (${collections[c].length})</button>`)
      .join('');

    const items = [...(collections[activeCat] || [])].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));

    const tagSet = new Set(['全部']);
    items.forEach((it) => parseTags(it.tags).forEach((t) => tagSet.add(t)));
    if (!tagSet.has(activeTag)) activeTag = '全部';
    tagsEl.innerHTML = tagSet.size > 1
      ? [...tagSet].map((t) => `<button class="mowi-chip ${t === activeTag ? 'active' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')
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
      listEl.innerHTML = '<div class="mowi-status">没有找到匹配的条目</div>';
      return;
    }

    listEl.innerHTML = filtered.map((it) => {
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
          buttons.push(makeCopyBtn('仅提示词', mainText));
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
        ...tags.map((t) => `<span class="mowi-mini-tag">${escapeHtml(t)}</span>`),
        linkedArtist ? `<span class="mowi-mini-tag link">画师：${escapeHtml(linkedArtist.title)}</span>` : '',
        linkedNeg ? `<span class="mowi-mini-tag link">负面：${escapeHtml(linkedNeg.title)}</span>` : '',
      ].filter(Boolean);

      return `
        <div class="mowi-card">
          <div class="mowi-card-top">
            <span class="mowi-card-title">${escapeHtml(title)}</span>
            <div class="mowi-card-actions">${buttons.join('')}</div>
          </div>
          ${badges.length ? `<div class="mowi-card-meta">${badges.join('')}</div>` : ''}
          ${it.note ? `<div class="mowi-card-note">${escapeHtml(it.note)}</div>` : ''}
          ${mainText ? `<div class="mowi-card-prompt" title="点一下展开或收起">${escapeHtml(mainText)}</div>` : ''}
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
    if (!silent) listEl.innerHTML = '<div class="mowi-status">正在拉取最新词库...</div>';
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      collections = normalizeData(json);
      buildMaps();
      localStorage.setItem(STORAGE_CACHE, JSON.stringify(collections));
      render();
    } catch (err) {
      if (!Object.keys(collections).length) {
        listEl.innerHTML = `<div class="mowi-status">拉取失败：${escapeHtml(err.message)}<br/>请确认 1Panel 已给网站加上跨域放行</div>`;
      }
    }
  }

  const openDrawer = () => {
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
    }
  };
  const closeDrawer = () => {
    mask.classList.remove('open');
    panel.classList.remove('open');
  };

  fab.addEventListener('click', openDrawer);
  mask.addEventListener('click', closeDrawer);
  panel.querySelector('#mowi-close').addEventListener('click', closeDrawer);
  panel.querySelector('#mowi-refresh').addEventListener('click', () => fetchData(false));
  panel.querySelector('#mowi-toggle-cfg').addEventListener('click', () => cfgBar.classList.toggle('open'));
  panel.querySelector('#mowi-save-url').addEventListener('click', () => {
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
    const copyBtn = e.target.closest('.mowi-copy-btn');
    if (copyBtn) {
      const ok = await copyText(copyPayloads[Number(copyBtn.dataset.cid)] || '');
      const old = copyBtn.textContent;
      copyBtn.textContent = ok ? '已复制' : '失败';
      setTimeout(() => { copyBtn.textContent = old; }, 1200);
      return;
    }
    const promptBox = e.target.closest('.mowi-card-prompt');
    if (promptBox) promptBox.classList.toggle('expanded');
  });
})();
