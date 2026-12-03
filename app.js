(function (global) {
  'use strict';

  const API = global.CRM_API;
  const GRAPH = global.CRM_GRAPH;

  const CLOSENESS_ORDER = {
    摯友: 1,
    核心人脈: 2,
    一般朋友: 3,
    點頭之交: 4,
    不熟: 5
  };

  const FIELD_LABELS = {
    company: '公司',
    closeness: '親近程度',
    isUnfamiliar: '是否不熟',
    region: '地區',
    jobTitle: '職稱',
    metOccasion: '認識場合',
    foodLikesDislikes: '飲食偏好',
    interests: '興趣',
    favoriteThingsAndGifts: '喜歡的事物',
    socialTaboos: '社交地雷',
    recentGoalsAndWorries: '近期動態',
    _any: '全檔案'
  };

  const OP_LABELS = {
    equals: '=',
    contains: '包含',
    notContains: '不包含'
  };

  const state = {
    persons: [],
    edges: [],
    records: [],
    savedChips: [],
    customClusters: [],
    graphPositions: {},
    lastSyncedAt: '',
    serverDate: '',
    currentView: 'home',
    searchQuery: '',
    sortBy: 'updatedAt_desc',
    activeChipIds: [],
    editingPersonId: null,
    isCreatingNewPerson: false,
    editingAvatarBase64: '',
    editingCustomDates: [],
    lastNonUnfamiliarCloseness: '一般朋友',
    editingRecordId: null,
    selectedGraphPersonId: null,
    editingEdgeId: null,
    clusterMode: 'none',
    selectedClusterColor: '#2563eb',
    addChipTrack: 'filter',
    cropState: {
      img: null,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      dragging: false,
      lastX: 0,
      lastY: 0
    }
  };

  /* ==================== Helpers ==================== */

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateOnly(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : s;
  }

  function showToast(message, type) {
    const container = $('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type ? `is-${type}` : ''}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  }

  function openModal(modalId) {
    const el = $(modalId);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(modalId) {
    const el = $(modalId);
    if (el) el.classList.add('hidden');
  }

  function persistCache() {
    API.saveCache({
      persons: state.persons,
      edges: state.edges,
      records: state.records,
      lastSyncedAt: state.lastSyncedAt,
      serverDate: state.serverDate
    });
    updateDatalists();
    updateSettingsStats();
  }

  function setSyncPill(mode, text) {
    const pill = $('sync-status-pill');
    const label = $('sync-status-text');
    if (!pill || !label) return;
    pill.classList.remove('is-synced', 'is-syncing', 'is-error');
    if (mode) pill.classList.add(`is-${mode}`);
    label.textContent = text;
  }

  function renderAvatarHtml(person) {
    if (person.avatarBase64 && person.avatarBase64.startsWith('data:image/')) {
      return `<img src="${escapeHtml(person.avatarBase64)}" alt="${escapeHtml(person.name)}">`;
    }
    const initials = GRAPH.getInitials(person.name);
    const bg = GRAPH.getAvatarColor(person.personId || person.name);
    return `<span style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:${bg};color:#fff;">${escapeHtml(initials)}</span>`;
  }

  function isPersonUnfamiliar(person) {
    return Boolean(person.isUnfamiliar) || person.closeness === '不熟';
  }

  /* ==================== Date Dropdowns ==================== */

  function populateYmdSelects() {
    const currentYear = new Date().getFullYear();
    const yearOpts = ['<option value="">— 取消 / 未設定 —</option>'];
    for (let y = currentYear; y >= 1930; y--) {
      yearOpts.push(`<option value="${y}">${y} 年</option>`);
    }

    const monthOpts = ['<option value="">— 取消 / 未設定 —</option>'];
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      monthOpts.push(`<option value="${mm}">${m} 月</option>`);
    }

    const dayOpts = ['<option value="">— 取消 / 未設定 —</option>'];
    for (let d = 1; d <= 31; d++) {
      const dd = String(d).padStart(2, '0');
      dayOpts.push(`<option value="${dd}">${d} 日</option>`);
    }

    const bdayYearOpts = ['<option value="">— 取消 / 清除 —</option>'];
    for (let y = currentYear; y >= 1930; y--) {
      bdayYearOpts.push(`<option value="${y}">${y} 年</option>`);
    }
    const bdayMonthOpts = ['<option value="">— 取消 / 清除 —</option>'];
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      bdayMonthOpts.push(`<option value="${mm}">${m} 月</option>`);
    }
    const bdayDayOpts = ['<option value="">— 取消 / 清除 —</option>'];
    for (let d = 1; d <= 31; d++) {
      const dd = String(d).padStart(2, '0');
      bdayDayOpts.push(`<option value="${dd}">${d} 日</option>`);
    }

    $('select-met-year').innerHTML = yearOpts.join('');
    $('select-met-month').innerHTML = monthOpts.join('');
    $('select-met-day').innerHTML = dayOpts.join('');

    $('select-bday-year').innerHTML = bdayYearOpts.join('');
    $('select-bday-month').innerHTML = bdayMonthOpts.join('');
    $('select-bday-day').innerHTML = bdayDayOpts.join('');
  }

  function updateDatalists() {
    const companies = Array.from(
      new Set(state.persons.map((p) => String(p.company || '').trim()).filter(Boolean))
    ).sort();
    const regions = Array.from(
      new Set(state.persons.map((p) => String(p.region || '').trim()).filter(Boolean))
    ).sort();

    $('datalist-companies').innerHTML = companies
      .map((c) => `<option value="${escapeHtml(c)}">`)
      .join('');
    $('datalist-regions').innerHTML = regions
      .map((r) => `<option value="${escapeHtml(r)}">`)
      .join('');
  }

  /* ==================== Navigation ==================== */

  function switchView(viewName) {
    state.currentView = viewName;

    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.remove('is-active');
    });
    const target = $(`view-${viewName}`);
    if (target) target.classList.add('is-active');

    const navKey = viewName === 'person' ? 'home' : viewName;
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.nav === navKey);
    });

    if (viewName === 'home') {
      renderHomeView();
    } else if (viewName === 'graph') {
      renderGraphView(false);
    } else if (viewName === 'settings') {
      renderSettingsView();
    }
  }

  /* ==================== Cloud Sync ==================== */

  async function syncFromCloud(isBackground) {
    const gasUrl = API.getGasUrl();
    if (!gasUrl) {
      setSyncPill('', '未連線（僅本地）');
      return false;
    }

    setSyncPill('syncing', '同步中...');
    try {
      const data = await API.fetchAllData(gasUrl);
      state.persons = data.persons;
      state.edges = data.edges;
      state.records = data.records;
      state.lastSyncedAt = data.lastSyncedAt;
      state.serverDate = data.serverDate;
      persistCache();
      setSyncPill('synced', '已同步雲端');

      if (state.currentView === 'home') {
        renderHomeView();
      } else if (state.currentView === 'graph') {
        renderGraphView(false);
      } else if (state.currentView === 'person' && state.editingPersonId) {
        const refreshed = state.persons.find((p) => p.personId === state.editingPersonId);
        if (refreshed) {
          renderPersonRecords(refreshed.personId);
          renderPersonLinkedEdges(refreshed.personId);
        }
      } else if (state.currentView === 'settings') {
        renderSettingsView();
      }

      if (!isBackground) {
        showToast('已從 Google 試算表同步最新資料', 'success');
      }
      return true;
    } catch (err) {
      setSyncPill('error', '同步失敗');
      if (!isBackground) {
        showToast(err.message || '雲端同步失敗', 'error');
      }
      return false;
    }
  }

  /* ==================== Home View & Dual-Track Filters ==================== */

  function personMatchesChip(person, recordsByPerson, chip) {
    if (chip.track === 'keyword') {
      const kw = String(chip.value || '').trim().toLowerCase();
      if (!kw) return true;
      const personText = Object.keys(person)
        .filter((k) => k !== 'avatarBase64')
        .map((k) => String(person[k] || ''))
        .join(' ')
        .toLowerCase();
      const recsText = (recordsByPerson[person.personId] || [])
        .map((r) => String(r.content || ''))
        .join(' ')
        .toLowerCase();
      return `${personText} ${recsText}`.includes(kw);
    }

    // Track 1: 常用篩選（特定欄位條件）
    const field = chip.field || 'company';
    const op = chip.operator || 'equals';
    const targetVal = String(chip.value || '').trim().toLowerCase();

    if (field === 'isUnfamiliar') {
      const actual = isPersonUnfamiliar(person) ? 'true' : 'false';
      const wantTrue =
        targetVal === 'true' || targetVal === '1' || targetVal === '是' || targetVal === '不熟';
      return op === 'notContains' ? actual !== (wantTrue ? 'true' : 'false') : actual === (wantTrue ? 'true' : 'false');
    }

    const fieldVal = String(person[field] || '').trim().toLowerCase();
    if (op === 'equals') return fieldVal === targetVal;
    if (op === 'notContains') return !fieldVal.includes(targetVal);
    return fieldVal.includes(targetVal);
  }

  function personMatchesSearch(person, recordsByPerson, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const personText = Object.keys(person)
      .filter((k) => k !== 'avatarBase64')
      .map((k) => String(person[k] || ''))
      .join(' ')
      .toLowerCase();
    const recsText = (recordsByPerson[person.personId] || [])
      .map((r) => String(r.content || ''))
      .join(' ')
      .toLowerCase();
    return `${personText} ${recsText}`.includes(q);
  }

  function renderFilterChipsBar() {
    const bar = $('filter-chips-bar');
    if (!bar) return;

    const allActive = state.activeChipIds.length === 0;
    const chipsHtml = [
      `<button type="button" class="chip chip-all ${allActive ? 'is-active' : ''}" data-chip-id="__all">全部人物</button>`
    ];

    state.savedChips.forEach((chip) => {
      const isActive = state.activeChipIds.includes(chip.id);
      const trackClass = chip.track === 'keyword' ? 'chip-keyword' : 'chip-filter';
      const trackLabel = chip.track === 'keyword' ? '關鍵字' : '篩選';
      chipsHtml.push(`
        <button type="button" class="chip ${trackClass} ${isActive ? 'is-active' : ''}" data-chip-id="${escapeHtml(chip.id)}">
          <span class="chip-tag-type">${trackLabel}</span>
          <span>${escapeHtml(chip.label)}</span>
        </button>
      `);
    });

    bar.innerHTML = chipsHtml.join('');

    bar.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.chipId;
        if (cid === '__all') {
          state.activeChipIds = [];
        } else if (state.activeChipIds.includes(cid)) {
          state.activeChipIds = state.activeChipIds.filter((id) => id !== cid);
        } else {
          state.activeChipIds = [...state.activeChipIds, cid];
        }
        renderHomeView();
      });
    });
  }

  function renderHomeView() {
    renderFilterChipsBar();

    const recordsByPerson = {};
    state.records.forEach((r) => {
      if (!recordsByPerson[r.personId]) recordsByPerson[r.personId] = [];
      recordsByPerson[r.personId].push(r);
    });

    const activeChips = state.savedChips.filter((c) => state.activeChipIds.includes(c.id));

    let filtered = state.persons.filter((p) => {
      if (!personMatchesSearch(p, recordsByPerson, state.searchQuery)) return false;
      for (let i = 0; i < activeChips.length; i++) {
        if (!personMatchesChip(p, recordsByPerson, activeChips[i])) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (state.sortBy === 'closeness') {
        const oa = CLOSENESS_ORDER[a.closeness] || 99;
        const ob = CLOSENESS_ORDER[b.closeness] || 99;
        if (oa !== ob) return oa - ob;
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      }
      if (state.sortBy === 'name') {
        return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
      }
      const dateCmp = String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
    });

    $('home-result-count').textContent = String(filtered.length);
    const grid = $('person-cards-grid');
    const emptyEl = $('home-empty-state');

    if (filtered.length === 0) {
      grid.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    grid.innerHTML = filtered
      .map((p) => {
        const unfamiliar = isPersonUnfamiliar(p);
        const closeness = p.closeness || '一般朋友';
        const updatedDate = formatDateOnly(p.updatedAt) || '尚未記錄';
        const metaParts = [];
        if (p.company) metaParts.push(`🏢 ${p.company}`);
        if (p.jobTitle) metaParts.push(`💼 ${p.jobTitle}`);
        if (p.region) metaParts.push(`📍 ${p.region}`);

        const snippet =
          p.recentGoalsAndWorries ||
          p.interests ||
          p.appearancePersonality ||
          p.foodLikesDislikes ||
          '尚未填寫喜好或近期動態';

        return `
          <article class="person-card ${unfamiliar ? 'is-unfamiliar-card' : ''}" data-person-id="${escapeHtml(p.personId)}">
            <div class="person-card-top">
              <div class="avatar-circle ${unfamiliar ? 'is-unfamiliar-avatar' : ''}">
                ${renderAvatarHtml(p)}
              </div>
              <div class="person-card-title-block">
                <div class="person-card-name-row">
                  <h3 class="person-card-name">${escapeHtml(p.name || '未命名')}</h3>
                  ${p.nickname ? `<span class="person-card-nickname">(${escapeHtml(p.nickname)})</span>` : ''}
                </div>
                <div class="person-card-badges">
                  <span class="badge-closeness" data-level="${escapeHtml(closeness)}">${escapeHtml(closeness)}</span>
                  ${unfamiliar ? '<span class="badge-unfamiliar">⚠ 不熟</span>' : ''}
                </div>
              </div>
            </div>

            <div class="person-card-meta">
              ${metaParts.length > 0 ? metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join('') : '<span>尚未填寫公司 / 地區</span>'}
            </div>

            <div class="person-card-snippet">${escapeHtml(snippet)}</div>

            <div class="person-card-footer">
              <span class="updated-at-label">最後更新：${escapeHtml(updatedDate)}</span>
              <button type="button" class="btn btn-outline btn-xs btn-card-duplicate" data-dup-id="${escapeHtml(p.personId)}">
                📋 複製此人物
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.person-card').forEach((card) => {
      card.addEventListener('click', (evt) => {
        if (evt.target.closest('.btn-card-duplicate')) return;
        openPersonDossier(card.dataset.personId);
      });
    });

    grid.querySelectorAll('.btn-card-duplicate').forEach((btn) => {
      btn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        duplicatePerson(btn.dataset.dupId);
      });
    });
  }

  /* ==================== Add / Manage Dual-Track Chips ==================== */

  function setAddChipTrack(track) {
    state.addChipTrack = track;
    $('tab-track-filter').classList.toggle('is-active', track === 'filter');
    $('tab-track-keyword').classList.toggle('is-active', track === 'keyword');
    $('panel-track-filter').classList.toggle('hidden', track !== 'filter');
    $('panel-track-keyword').classList.toggle('hidden', track !== 'keyword');
  }

  function handleSaveChip() {
    let newChip;
    if (state.addChipTrack === 'filter') {
      const field = $('chip-filter-field').value;
      const operator = $('chip-filter-operator').value;
      const value = $('chip-filter-value').value.trim();
      const customLabel = $('chip-filter-label').value.trim();

      if (!value) {
        showToast('請輸入篩選值', 'warn');
        return;
      }

      const autoLabel = `${FIELD_LABELS[field] || field} ${OP_LABELS[operator] || operator} ${value}`;
      newChip = {
        id: API.generateLocalId('chip'),
        track: 'filter',
        field,
        operator,
        value,
        label: customLabel || autoLabel
      };
      $('chip-filter-value').value = '';
      $('chip-filter-label').value = '';
    } else {
      const keyword = $('chip-keyword-value').value.trim();
      const customLabel = $('chip-keyword-label').value.trim();

      if (!keyword) {
        showToast('請輸入關鍵字', 'warn');
        return;
      }

      newChip = {
        id: API.generateLocalId('chip'),
        track: 'keyword',
        value: keyword,
        label: customLabel || keyword
      };
      $('chip-keyword-value').value = '';
      $('chip-keyword-label').value = '';
    }

    state.savedChips.push(newChip);
    API.saveSavedChips(state.savedChips);
    closeModal('modal-add-chip');
    renderHomeView();
    showToast(`已新增${newChip.track === 'filter' ? '常用篩選' : '常用關鍵字'}`, 'success');
  }

  function renderManageChipsModal() {
    const list = $('manage-chips-list');
    if (state.savedChips.length === 0) {
      list.innerHTML = '<p class="form-hint">目前尚未建立任何常用篩選或關鍵字。</p>';
      return;
    }

    list.innerHTML = state.savedChips
      .map((chip) => {
        const badgeCls = chip.track === 'keyword' ? 'chip-keyword' : 'chip-filter';
        const trackName = chip.track === 'keyword' ? '常用關鍵字' : '常用篩選';
        const detail =
          chip.track === 'keyword'
            ? `全檔案搜尋：「${chip.value}」`
            : `${FIELD_LABELS[chip.field] || chip.field} ${OP_LABELS[chip.operator] || ''} ${chip.value}`;
        return `
          <div class="manage-row">
            <div>
              <span class="chip ${badgeCls}" style="cursor:default;padding:2px 8px;font-size:0.75rem;">${trackName}</span>
              <strong style="margin-left:6px;">${escapeHtml(chip.label)}</strong>
              <div class="form-hint" style="margin-top:2px;">${escapeHtml(detail)}</div>
            </div>
            <button type="button" class="btn btn-danger-outline btn-xs btn-del-chip" data-del-chip="${escapeHtml(chip.id)}">刪除</button>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('.btn-del-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delChip;
        state.savedChips = state.savedChips.filter((c) => c.id !== id);
        state.activeChipIds = state.activeChipIds.filter((aid) => aid !== id);
        API.saveSavedChips(state.savedChips);
        renderManageChipsModal();
        renderHomeView();
      });
    });
  }

  /* ==================== Person Dossier & Edit View ==================== */

  function getSelectedCloseness() {
    const checked = document.querySelector('input[name="closeness"]:checked');
    return checked ? checked.value : '一般朋友';
  }

  function setSelectedCloseness(level) {
    const target = level || '一般朋友';
    if (target !== '不熟') {
      state.lastNonUnfamiliarCloseness = target;
    }
    const radios = document.querySelectorAll('input[name="closeness"]');
    let matched = false;
    radios.forEach((r) => {
      if (r.value === target) {
        r.checked = true;
        matched = true;
      } else {
        r.checked = false;
      }
    });
    if (!matched) {
      const fallback = document.querySelector('input[name="closeness"][value="一般朋友"]');
      if (fallback) fallback.checked = true;
    }
  }

  function refreshPersonHeaderStatus() {
    const closeness = getSelectedCloseness();
    const unfamiliar = $('input-is-unfamiliar').checked || closeness === '不熟';
    const nameVal = $('input-name').value.trim();

    $('person-view-title').textContent = state.isCreatingNewPerson
      ? nameVal || '新增人物檔案'
      : nameVal || '人物檔案';

    const cBadge = $('person-header-closeness-badge');
    cBadge.textContent = closeness;
    cBadge.dataset.level = closeness;

    $('person-header-unfamiliar-badge').classList.toggle('hidden', !unfamiliar);
    $('person-avatar-preview').classList.toggle('is-unfamiliar-avatar', unfamiliar);
  }

  function refreshPersonAvatarPreview() {
    const preview = $('person-avatar-preview');
    const name = $('input-name').value.trim() || '新';
    const fakePerson = {
      personId: state.editingPersonId || 'new',
      name,
      avatarBase64: state.editingAvatarBase64
    };
    preview.innerHTML = renderAvatarHtml(fakePerson);
    $('btn-remove-avatar').classList.toggle('hidden', !state.editingAvatarBase64);
  }

  function renderCustomDatesEditor() {
    const list = $('custom-dates-list');
    if (state.editingCustomDates.length === 0) {
      list.innerHTML = '<p class="form-hint">尚無自訂重要日期，可點擊右上角「＋ 新增重要日期」。</p>';
      return;
    }

    list.innerHTML = state.editingCustomDates
      .map((item, idx) => {
        const hasYear = Boolean(item.hasYear);
        let pickerHtml = '';
        if (hasYear) {
          const val = /^\d{4}-\d{2}-\d{2}$/.test(item.dateStr || '') ? item.dateStr : '';
          pickerHtml = `<input type="date" class="form-control custom-date-full" data-idx="${idx}" value="${escapeHtml(val)}">`;
        } else {
          const parts = String(item.dateStr || '').split('-');
          const selM = parts.length === 2 ? parts[0] : '';
          const selD = parts.length === 2 ? parts[1] : '';
          let mOpts = '<option value="">月</option>';
          for (let m = 1; m <= 12; m++) {
            const mm = String(m).padStart(2, '0');
            mOpts += `<option value="${mm}" ${selM === mm ? 'selected' : ''}>${m}月</option>`;
          }
          let dOpts = '<option value="">日</option>';
          for (let d = 1; d <= 31; d++) {
            const dd = String(d).padStart(2, '0');
            dOpts += `<option value="${dd}" ${selD === dd ? 'selected' : ''}>${d}日</option>`;
          }
          pickerHtml = `
            <select class="form-control custom-date-mm" data-idx="${idx}" style="width:78px">${mOpts}</select>
            <select class="form-control custom-date-dd" data-idx="${idx}" style="width:78px">${dOpts}</select>
          `;
        }

        return `
          <div class="custom-date-item" data-cd-idx="${idx}">
            <select class="form-control custom-date-format-select" data-idx="${idx}" aria-label="日期格式">
              <option value="full" ${hasYear ? 'selected' : ''}>年-月-日</option>
              <option value="md" ${!hasYear ? 'selected' : ''}>僅月-日</option>
            </select>
            <div class="custom-date-picker-group">${pickerHtml}</div>
            <input type="text" class="form-control custom-date-label-input" data-idx="${idx}" value="${escapeHtml(item.label || '')}" placeholder="自由填寫這是什麼日子（例如：結婚紀念日）">
            <button type="button" class="btn btn-danger-outline btn-xs btn-remove-custom-date" data-idx="${idx}">刪除</button>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('.custom-date-format-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.idx);
        const item = state.editingCustomDates[idx];
        const nextHasYear = sel.value === 'full';
        item.hasYear = nextHasYear;
        if (nextHasYear) {
          if (/^\d{2}-\d{2}$/.test(item.dateStr || '')) {
            item.dateStr = `${new Date().getFullYear()}-${item.dateStr}`;
          } else if (!/^\d{4}-\d{2}-\d{2}$/.test(item.dateStr || '')) {
            item.dateStr = '';
          }
        } else {
          if (/^\d{4}-\d{2}-\d{2}$/.test(item.dateStr || '')) {
            item.dateStr = item.dateStr.slice(5);
          } else if (!/^\d{2}-\d{2}$/.test(item.dateStr || '')) {
            item.dateStr = '';
          }
        }
        renderCustomDatesEditor();
      });
    });

    list.querySelectorAll('.custom-date-full').forEach((inp) => {
      inp.addEventListener('change', () => {
        const idx = Number(inp.dataset.idx);
        state.editingCustomDates[idx].dateStr = inp.value;
      });
    });

    list.querySelectorAll('.custom-date-mm, .custom-date-dd').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.idx);
        const row = list.querySelector(`.custom-date-item[data-cd-idx="${idx}"]`);
        const mm = row.querySelector('.custom-date-mm').value;
        const dd = row.querySelector('.custom-date-dd').value;
        state.editingCustomDates[idx].dateStr = mm && dd ? `${mm}-${dd}` : mm || dd ? `${mm}-${dd}` : '';
      });
    });

    list.querySelectorAll('.custom-date-label-input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.idx);
        state.editingCustomDates[idx].label = inp.value;
      });
    });

    list.querySelectorAll('.btn-remove-custom-date').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        state.editingCustomDates.splice(idx, 1);
        renderCustomDatesEditor();
      });
    });
  }

  function renderPersonLinkedEdges(personId) {
    const box = $('person-linked-edges-summary');
    if (!personId || state.isCreatingNewPerson) {
      box.innerHTML = '<span class="form-hint">儲存人物後，可至「人物關係圖」建立與其他人的連線。</span>';
      return;
    }

    const personMap = {};
    state.persons.forEach((p) => {
      personMap[p.personId] = p;
    });

    const related = state.edges.filter(
      (e) => e.sourcePersonId === personId || e.targetPersonId === personId
    );

    if (related.length === 0) {
      box.innerHTML = '<span class="form-hint">尚無關係連線，點擊右上方按鈕至關係圖新增。</span>';
      return;
    }

    box.innerHTML = related
      .map((edge) => {
        const otherId = edge.sourcePersonId === personId ? edge.targetPersonId : edge.sourcePersonId;
        const other = personMap[otherId];
        const otherName = other ? other.name : '(已移除人物)';
        return `
          <button type="button" class="edge-summary-pill" data-edit-edge="${escapeHtml(edge.edgeId)}">
            <span>🔗 ${escapeHtml(edge.relationLabel)}</span>
            <span>→ ${escapeHtml(otherName)}</span>
          </button>
        `;
      })
      .join('');

    box.querySelectorAll('.edge-summary-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        openEdgeModal({ edgeId: btn.dataset.editEdge });
      });
    });
  }

  function renderPersonRecords(personId) {
    const interList = $('interaction-records-list');
    const intelList = $('intel-records-list');

    if (!personId || state.isCreatingNewPerson) {
      interList.innerHTML = '<p class="form-hint">儲存人物後即可記錄互動；或填妥姓名後直接按新增，系統會自動建檔並儲存。</p>';
      intelList.innerHTML = '<p class="form-hint">儲存人物後即可新增其他情報（亦支援從 LINE 對話分析匯入）。</p>';
      return;
    }

    const personRecs = state.records
      .filter((r) => r.personId === personId)
      .sort((a, b) => {
        const da = a.dateStr || a.createdAt || '';
        const db = b.dateStr || b.createdAt || '';
        return db.localeCompare(da);
      });

    const interactions = personRecs.filter((r) => r.recordType !== 'intel');
    const intels = personRecs.filter((r) => r.recordType === 'intel');

    interList.innerHTML =
      interactions.length === 0
        ? '<p class="form-hint">尚無互動紀錄。</p>'
        : interactions.map((r) => renderSingleRecordHtml(r)).join('');

    intelList.innerHTML =
      intels.length === 0
        ? '<p class="form-hint">尚無其他情報。</p>'
        : intels.map((r) => renderSingleRecordHtml(r)).join('');

    bindRecordListEvents(interList);
    bindRecordListEvents(intelList);
  }

  function renderSingleRecordHtml(r) {
    const isEditing = state.editingRecordId === r.recordId;
    const isIntel = r.recordType === 'intel';
    const dateBadge =
      r.hasDate && r.dateStr
        ? `<span class="record-date-pill">📅 ${escapeHtml(formatDateOnly(r.dateStr))}</span>`
        : isIntel
        ? '<span class="record-date-pill">📝 純文字情報</span>'
        : '<span class="record-date-pill">無日期</span>';

    const sourceBadge =
      r.sourceApp === 'line_analyzer'
        ? '<span class="record-source-line">💬 LINE 對話分析</span>'
        : '';

    if (isEditing) {
      return `
        <div class="record-item" data-record-id="${escapeHtml(r.recordId)}">
          <div class="record-edit-box">
            ${
              isIntel
                ? `<div class="intel-date-toggle-row">
                    <label class="checkbox-inline">
                      <input type="checkbox" class="edit-rec-has-date" ${r.hasDate ? 'checked' : ''}>
                      <span>附加日期</span>
                    </label>
                    <input type="date" class="form-control date-input-sm edit-rec-date ${r.hasDate ? '' : 'hidden'}" value="${escapeHtml(formatDateOnly(r.dateStr))}">
                  </div>`
                : `<input type="date" class="form-control date-input-sm edit-rec-date" value="${escapeHtml(formatDateOnly(r.dateStr))}">`
            }
            <textarea class="form-control edit-rec-content" rows="2">${escapeHtml(r.content)}</textarea>
            <div class="btn-row">
              <button type="button" class="btn btn-primary btn-xs btn-save-rec-edit" data-rec-id="${escapeHtml(r.recordId)}">儲存修改</button>
              <button type="button" class="btn btn-ghost btn-xs btn-cancel-rec-edit">取消</button>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="record-item" data-record-id="${escapeHtml(r.recordId)}">
        <div class="record-item-head">
          <div class="record-meta-badges">
            ${dateBadge}
            ${sourceBadge}
          </div>
          <div class="record-actions">
            <button type="button" class="btn btn-ghost btn-xs btn-edit-rec" data-rec-id="${escapeHtml(r.recordId)}">編輯</button>
            <button type="button" class="btn btn-danger-outline btn-xs btn-del-rec" data-rec-id="${escapeHtml(r.recordId)}">刪除</button>
          </div>
        </div>
        <p class="record-content">${escapeHtml(r.content)}</p>
      </div>
    `;
  }

  function bindRecordListEvents(container) {
    container.querySelectorAll('.btn-edit-rec').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingRecordId = btn.dataset.recId;
        renderPersonRecords(state.editingPersonId);
      });
    });

    container.querySelectorAll('.btn-cancel-rec-edit').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingRecordId = null;
        renderPersonRecords(state.editingPersonId);
      });
    });

    container.querySelectorAll('.edit-rec-has-date').forEach((chk) => {
      chk.addEventListener('change', () => {
        const box = chk.closest('.record-edit-box');
        const dateInp = box.querySelector('.edit-rec-date');
        dateInp.classList.toggle('hidden', !chk.checked);
      });
    });

    container.querySelectorAll('.btn-save-rec-edit').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const recId = btn.dataset.recId;
        const existing = state.records.find((r) => r.recordId === recId);
        if (!existing) return;

        const box = btn.closest('.record-edit-box');
        const content = box.querySelector('.edit-rec-content').value.trim();
        if (!content) {
          showToast('紀錄內容不可為空', 'warn');
          return;
        }

        const hasDateChk = box.querySelector('.edit-rec-has-date');
        const dateInp = box.querySelector('.edit-rec-date');
        const hasDate = hasDateChk ? hasDateChk.checked : Boolean(dateInp && dateInp.value);
        const dateStr = hasDate && dateInp ? dateInp.value : '';

        await saveOrUpdateRecord({
          ...existing,
          hasDate,
          dateStr,
          content
        });
        state.editingRecordId = null;
        renderPersonRecords(state.editingPersonId);
      });
    });

    container.querySelectorAll('.btn-del-rec').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const recId = btn.dataset.recId;
        if (!confirm('確定要刪除這筆紀錄嗎？')) return;
        await handleDeleteRecord(recId);
      });
    });
  }

  function openPersonDossier(personId) {
    const isNew = !personId;
    state.isCreatingNewPerson = isNew;
    state.editingRecordId = null;

    let person;
    if (isNew) {
      person = API.normalizePerson({
        personId: API.generateLocalId('p'),
        closeness: '一般朋友',
        isUnfamiliar: false,
        customDatesJson: '[]'
      });
    } else {
      const found = state.persons.find((p) => p.personId === personId);
      if (!found) {
        showToast('找不到該人物資料', 'error');
        return;
      }
      person = API.normalizePerson(found);
    }

    state.editingPersonId = person.personId;
    state.editingAvatarBase64 = person.avatarBase64 || '';

    try {
      const parsedDates = JSON.parse(person.customDatesJson || '[]');
      state.editingCustomDates = Array.isArray(parsedDates) ? parsedDates : [];
    } catch (e) {
      state.editingCustomDates = [];
    }

    $('input-name').value = person.name;
    $('input-nickname').value = person.nickname;
    setSelectedCloseness(person.closeness || '一般朋友');
    $('input-is-unfamiliar').checked = isPersonUnfamiliar(person);

    $('input-met-occasion').value = person.metOccasion;
    $('select-met-year').value = person.metYear;
    $('select-met-month').value = person.metMonth;
    $('select-met-day').value = person.metDay;
    $('input-region').value = person.region;
    $('input-job-title').value = person.jobTitle;
    $('input-company').value = person.company;

    $('select-bday-year').value = person.bdayYear;
    $('select-bday-month').value = person.bdayMonth;
    $('select-bday-day').value = person.bdayDay;
    $('input-appearance-personality').value = person.appearancePersonality;

    $('input-food-likes-dislikes').value = person.foodLikesDislikes;
    $('input-interests').value = person.interests;
    $('input-favorite-things-and-gifts').value = person.favoriteThingsAndGifts;
    $('input-social-taboos').value = person.socialTaboos;

    $('input-family-relations').value = person.familyRelations;
    $('input-recent-goals-and-worries').value = person.recentGoalsAndWorries;

    $('person-header-updated-at').textContent = isNew
      ? '最後更新：尚未儲存'
      : `最後更新：${formatDateOnly(person.updatedAt) || API.getTodayDateStr()}`;

    $('btn-delete-person').classList.toggle('hidden', isNew);
    $('btn-duplicate-person').classList.toggle('hidden', isNew);
    $('btn-line-analyze').classList.toggle('hidden', isNew);

    $('input-interaction-date').value = API.getTodayDateStr();
    $('input-interaction-content').value = '';
    $('checkbox-intel-has-date').checked = false;
    $('intel-date-wrapper').classList.add('hidden');
    $('input-intel-date').value = API.getTodayDateStr();
    $('input-intel-content').value = '';

    refreshPersonAvatarPreview();
    refreshPersonHeaderStatus();
    renderCustomDatesEditor();
    renderPersonLinkedEdges(person.personId);
    renderPersonRecords(person.personId);

    switchView('person');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function collectPersonFormObject() {
    const closeness = getSelectedCloseness();
    const isUnfamiliar = $('input-is-unfamiliar').checked || closeness === '不熟';

    const cleanCustomDates = state.editingCustomDates
      .map((item) => ({
        id: item.id || API.generateLocalId('cd'),
        hasYear: Boolean(item.hasYear),
        dateStr: String(item.dateStr || '').trim(),
        label: String(item.label || '').trim()
      }))
      .filter((item) => item.dateStr || item.label);

    return API.normalizePerson({
      personId: state.editingPersonId,
      name: $('input-name').value.trim(),
      nickname: $('input-nickname').value.trim(),
      closeness: isUnfamiliar && closeness !== '不熟' ? '不熟' : closeness,
      isUnfamiliar,
      metOccasion: $('input-met-occasion').value.trim(),
      metYear: $('select-met-year').value,
      metMonth: $('select-met-month').value,
      metDay: $('select-met-day').value,
      region: $('input-region').value.trim(),
      jobTitle: $('input-job-title').value.trim(),
      company: $('input-company').value.trim(),
      bdayYear: $('select-bday-year').value,
      bdayMonth: $('select-bday-month').value,
      bdayDay: $('select-bday-day').value,
      customDatesJson: JSON.stringify(cleanCustomDates),
      appearancePersonality: $('input-appearance-personality').value.trim(),
      foodLikesDislikes: $('input-food-likes-dislikes').value.trim(),
      interests: $('input-interests').value.trim(),
      favoriteThingsAndGifts: $('input-favorite-things-and-gifts').value.trim(),
      socialTaboos: $('input-social-taboos').value.trim(),
      familyRelations: $('input-family-relations').value.trim(),
      recentGoalsAndWorries: $('input-recent-goals-and-worries').value.trim(),
      avatarBase64: state.editingAvatarBase64,
      updatedAt: API.getTodayDateStr()
    });
  }

  async function saveCurrentPerson(silentToast) {
    const personObj = collectPersonFormObject();
    if (!personObj.name) {
      showToast('請填寫人物「姓名」', 'warn');
      $('input-name').focus();
      return null;
    }

    if (personObj.avatarBase64 && personObj.avatarBase64.length > 49500) {
      showToast('頭像圖片過大，請重新裁切以縮小檔案大小', 'error');
      return null;
    }

    const btn = $('btn-save-person');
    btn.disabled = true;
    try {
      const res = await API.savePerson(personObj);
      const saved = res.person;

      const idx = state.persons.findIndex((p) => p.personId === saved.personId);
      if (idx === -1) {
        state.persons.unshift(saved);
      } else {
        state.persons[idx] = saved;
      }

      state.isCreatingNewPerson = false;
      state.editingPersonId = saved.personId;
      persistCache();

      $('person-header-updated-at').textContent = `最後更新：${formatDateOnly(saved.updatedAt)}`;
      $('btn-delete-person').classList.remove('hidden');
      $('btn-duplicate-person').classList.remove('hidden');
      $('btn-line-analyze').classList.remove('hidden');
      refreshPersonHeaderStatus();
      renderPersonLinkedEdges(saved.personId);
      renderPersonRecords(saved.personId);

      if (!silentToast) {
        showToast(
          res.synced ? '人物檔案已儲存並同步至雲端' : '已儲存於本地快取（未設定雲端網址）',
          'success'
        );
      }
      return saved;
    } catch (err) {
      showToast(err.message || '儲存人物檔案失敗', 'error');
      return null;
    } finally {
      btn.disabled = false;
    }
  }

  async function duplicatePerson(personId) {
    const source = state.persons.find((p) => p.personId === personId);
    if (!source) return;

    const cloned = API.normalizePerson({
      ...source,
      personId: API.generateLocalId('p'),
      name: `${source.name || '未命名'} (複製)`,
      updatedAt: API.getTodayDateStr()
    });

    try {
      const res = await API.savePerson(cloned);
      const saved = res.person;
      state.persons.unshift(saved);
      persistCache();
      showToast(`已複製人物「${saved.name}」`, 'success');
      openPersonDossier(saved.personId);
    } catch (err) {
      showToast(err.message || '複製人物失敗', 'error');
    }
  }

  async function handleDeleteCurrentPerson() {
    const personId = state.editingPersonId;
    if (!personId || state.isCreatingNewPerson) return;

    const person = state.persons.find((p) => p.personId === personId);
    const nameLabel = person ? person.name : '此人物';
    if (!confirm(`確定要刪除「${nameLabel}」嗎？該人物的所有關係連線與互動情報紀錄也會一併移除。`)) {
      return;
    }

    try {
      await API.deletePerson(personId);
      state.persons = state.persons.filter((p) => p.personId !== personId);
      state.edges = state.edges.filter(
        (e) => e.sourcePersonId !== personId && e.targetPersonId !== personId
      );
      state.records = state.records.filter((r) => r.personId !== personId);
      delete state.graphPositions[personId];
      API.saveGraphPositions(state.graphPositions);
      persistCache();
      showToast(`已刪除「${nameLabel}」`, 'success');
      switchView('home');
    } catch (err) {
      showToast(err.message || '刪除人物失敗', 'error');
    }
  }

  async function saveOrUpdateRecord(recordInput) {
    if (state.isCreatingNewPerson) {
      const savedPerson = await saveCurrentPerson(true);
      if (!savedPerson) return;
      recordInput.personId = savedPerson.personId;
    }

    try {
      const res = await API.saveRecord(recordInput);
      const saved = res.record;
      const idx = state.records.findIndex((r) => r.recordId === saved.recordId);
      if (idx === -1) {
        state.records.unshift(saved);
      } else {
        state.records[idx] = saved;
      }

      const pIdx = state.persons.findIndex((p) => p.personId === saved.personId);
      if (pIdx !== -1) {
        state.persons[pIdx].updatedAt = res.personUpdatedAt || API.getTodayDateStr();
        $('person-header-updated-at').textContent = `最後更新：${formatDateOnly(state.persons[pIdx].updatedAt)}`;
      }

      persistCache();
      renderPersonRecords(saved.personId);
      showToast(res.synced ? '紀錄已儲存並同步至雲端' : '紀錄已儲存於本地', 'success');
    } catch (err) {
      showToast(err.message || '儲存紀錄失敗', 'error');
    }
  }

  async function handleDeleteRecord(recordId) {
    const rec = state.records.find((r) => r.recordId === recordId);
    const personId = rec ? rec.personId : state.editingPersonId;
    try {
      const res = await API.deleteRecord(recordId, personId);
      state.records = state.records.filter((r) => r.recordId !== recordId);

      const pIdx = state.persons.findIndex((p) => p.personId === personId);
      if (pIdx !== -1) {
        state.persons[pIdx].updatedAt = res.personUpdatedAt || API.getTodayDateStr();
        $('person-header-updated-at').textContent = `最後更新：${formatDateOnly(state.persons[pIdx].updatedAt)}`;
      }

      persistCache();
      renderPersonRecords(personId);
      showToast('已刪除紀錄', 'success');
    } catch (err) {
      showToast(err.message || '刪除紀錄失敗', 'error');
    }
  }

  /* ==================== LINE Analyzer Handoff ==================== */

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        // Fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  async function jumpToLineAnalyzer(personId) {
    const person = state.persons.find((p) => p.personId === personId);
    if (!person) {
      showToast('請先儲存人物檔案後再使用此功能', 'warn');
      return;
    }

    const personMap = {};
    state.persons.forEach((p) => {
      personMap[p.personId] = p.name;
    });

    const records = state.records.filter((r) => r.personId === personId);
    const relations = state.edges
      .filter((e) => e.sourcePersonId === personId || e.targetPersonId === personId)
      .map((e) => {
        const otherId = e.sourcePersonId === personId ? e.targetPersonId : e.sourcePersonId;
        return {
          edgeId: e.edgeId,
          relationLabel: e.relationLabel,
          otherPersonId: otherId,
          otherPersonName: personMap[otherId] || ''
        };
      });

    const fullPayload = {
      exportedFrom: 'PersonalCRM',
      exportedAt: new Date().toISOString(),
      gasWebAppUrl: API.getGasUrl() || '',
      person,
      records,
      relations
    };

    const fullJson = JSON.stringify(fullPayload, null, 2);
    await copyTextToClipboard(fullJson);

    const lineAppUrl = API.getLineAppUrl();
    if (lineAppUrl) {
      let hashPayload = fullPayload;
      let encoded = encodeURIComponent(JSON.stringify(hashPayload));
      if (encoded.length > 8000 && person.avatarBase64) {
        hashPayload = {
          ...fullPayload,
          person: { ...person, avatarBase64: '' }
        };
        encoded = encodeURIComponent(JSON.stringify(hashPayload));
      }
      const cleanBase = lineAppUrl.split('#')[0];
      window.open(`${cleanBase}#crm_person=${encoded}`, '_blank', 'noopener');
      showToast('已複製人物完整資料並開啟 LINE 對話分析助手', 'success');
    } else {
      $('line-handoff-preview').value = fullJson;
      openModal('modal-line-handoff');
      showToast('已複製人物完整 JSON 到剪貼簿', 'success');
    }
  }

  /* ==================== Avatar Cropper ==================== */

  function drawCropCanvas() {
    const canvas = $('avatar-crop-canvas');
    const ctx = canvas.getContext('2d');
    const { img, scale, offsetX, offsetY } = state.cropState;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!img) return;

    const baseScale = Math.max(canvas.width / img.width, canvas.height / img.height);
    const drawScale = baseScale * scale;
    const drawW = img.width * drawScale;
    const drawH = img.height * drawScale;
    const x = (canvas.width - drawW) / 2 + offsetX;
    const y = (canvas.height - drawH) / 2 + offsetY;

    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, x, y, drawW, drawH);
  }

  function exportCroppedAvatarDataUri() {
    const srcCanvas = $('avatar-crop-canvas');
    const outCanvas = document.createElement('canvas');
    outCanvas.width = 180;
    outCanvas.height = 180;
    const ctx = outCanvas.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0, 180, 180);

    let quality = 0.78;
    let dataUri = outCanvas.toDataURL('image/jpeg', quality);
    while (dataUri.length > 42000 && quality > 0.3) {
      quality -= 0.1;
      dataUri = outCanvas.toDataURL('image/jpeg', quality);
    }
    return dataUri;
  }

  function setupCropperEvents() {
    const fileInput = $('person-avatar-input');
    const canvas = $('avatar-crop-canvas');
    const zoomSlider = $('avatar-crop-zoom');

    $('btn-upload-avatar').addEventListener('click', () => {
      fileInput.click();
    });

    $('btn-remove-avatar').addEventListener('click', () => {
      state.editingAvatarBase64 = '';
      refreshPersonAvatarPreview();
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          state.cropState = {
            img,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
            dragging: false,
            lastX: 0,
            lastY: 0
          };
          zoomSlider.value = '1';
          drawCropCanvas();
          openModal('modal-avatar-crop');
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
      fileInput.value = '';
    });

    zoomSlider.addEventListener('input', () => {
      state.cropState.scale = Number(zoomSlider.value) || 1;
      drawCropCanvas();
    });

    function startDrag(cx, cy) {
      state.cropState.dragging = true;
      state.cropState.lastX = cx;
      state.cropState.lastY = cy;
    }

    function moveDrag(cx, cy) {
      if (!state.cropState.dragging) return;
      state.cropState.offsetX += cx - state.cropState.lastX;
      state.cropState.offsetY += cy - state.cropState.lastY;
      state.cropState.lastX = cx;
      state.cropState.lastY = cy;
      drawCropCanvas();
    }

    function endDrag() {
      state.cropState.dragging = false;
    }

    canvas.addEventListener('mousedown', (e) => startDrag(e.clientX, e.clientY));
    window.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
    window.addEventListener('mouseup', endDrag);

    canvas.addEventListener('touchstart', (e) => {
      if (e.touches[0]) startDrag(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    canvas.addEventListener('touchmove', (e) => {
      if (e.touches[0]) moveDrag(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    canvas.addEventListener('touchend', endDrag);

    $('btn-avatar-crop-confirm').addEventListener('click', () => {
      state.editingAvatarBase64 = exportCroppedAvatarDataUri();
      refreshPersonAvatarPreview();
      closeModal('modal-avatar-crop');
      showToast('頭像已套用（請記得點擊「儲存檔案」）', 'success');
    });
  }

  /* ==================== Graph View & Edges & Clusters ==================== */

  function refreshGraphClusterDropdown() {
    const select = $('graph-cluster-select');
    const currentVal = state.clusterMode || 'none';
    const baseOpts = [
      { value: 'none', label: '不分群（自由網路）' },
      { value: 'company', label: '按公司分群' },
      { value: 'region', label: '按地區分群' },
      { value: 'closeness', label: '按親近程度分群' },
      { value: 'custom:all', label: '套用所有自訂分群' }
    ];

    const customOpts = state.customClusters.map((c) => ({
      value: `custom:${c.id}`,
      label: `自訂：${c.name}`
    }));

    select.innerHTML = [...baseOpts, ...customOpts]
      .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
      .join('');

    const exists = [...baseOpts, ...customOpts].some((o) => o.value === currentVal);
    state.clusterMode = exists ? currentVal : 'none';
    select.value = state.clusterMode;
  }

  function renderGraphView(forceLayout) {
    refreshGraphClusterDropdown();
    GRAPH.render({
      persons: state.persons,
      edges: state.edges,
      records: state.records,
      clusterMode: state.clusterMode,
      customClusters: state.customClusters,
      savedPositions: state.graphPositions,
      forceLayout,
      callbacks: {
        onNodeTap: (personId) => showGraphNodeCard(personId),
        onEdgeTap: (edgeId) => openEdgeModal({ edgeId }),
        onBackgroundTap: () => hideGraphNodeCard(),
        onPositionsChange: (posMap) => {
          state.graphPositions = { ...state.graphPositions, ...posMap };
          API.saveGraphPositions(state.graphPositions);
        }
      }
    });
    setTimeout(() => GRAPH.resize(), 40);
  }

  function showGraphNodeCard(personId) {
    const person = state.persons.find((p) => p.personId === personId);
    if (!person) return;
    state.selectedGraphPersonId = personId;

    const unfamiliar = isPersonUnfamiliar(person);
    const avatarEl = $('graph-node-avatar');
    avatarEl.innerHTML = renderAvatarHtml(person);
    avatarEl.classList.toggle('is-unfamiliar-avatar', unfamiliar);

    $('graph-node-name').textContent = person.name || '未命名';
    $('graph-node-nickname').textContent = person.nickname ? `暱稱 / 英文名：${person.nickname}` : '';
    const cBadge = $('graph-node-closeness');
    cBadge.textContent = person.closeness || '一般朋友';
    cBadge.dataset.level = person.closeness || '一般朋友';
    $('graph-node-unfamiliar').classList.toggle('hidden', !unfamiliar);

    const meta = [person.company, person.jobTitle, person.region].filter(Boolean).join(' · ');
    $('graph-node-meta').textContent = meta || '尚未填寫公司與地區';
    $('graph-node-tastes').textContent =
      [person.foodLikesDislikes, person.interests].filter(Boolean).join('；') || '無';
    $('graph-node-taboos').textContent = person.socialTaboos || '無';

    const personMap = {};
    state.persons.forEach((p) => {
      personMap[p.personId] = p.name;
    });
    const edges = state.edges.filter(
      (e) => e.sourcePersonId === personId || e.targetPersonId === personId
    );
    const edgesListEl = $('graph-node-edges-list');
    if (edges.length === 0) {
      edgesListEl.innerHTML = '<span class="form-hint">尚無關係連線</span>';
    } else {
      edgesListEl.innerHTML = edges
        .map((e) => {
          const otherId = e.sourcePersonId === personId ? e.targetPersonId : e.sourcePersonId;
          return `
            <button type="button" class="edge-summary-pill" data-card-edge="${escapeHtml(e.edgeId)}">
              ${escapeHtml(e.relationLabel)} → ${escapeHtml(personMap[otherId] || '?')}
            </button>
          `;
        })
        .join('');

      edgesListEl.querySelectorAll('[data-card-edge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openEdgeModal({ edgeId: btn.dataset.cardEdge });
        });
      });
    }

    $('graph-node-card').classList.remove('hidden');
  }

  function hideGraphNodeCard() {
    state.selectedGraphPersonId = null;
    $('graph-node-card').classList.add('hidden');
  }

  function openEdgeModal(opts) {
    if (state.persons.length < 2) {
      showToast('至少需要 2 位人物才能建立關係連線', 'warn');
      return;
    }

    const edge = opts && opts.edgeId ? state.edges.find((e) => e.edgeId === opts.edgeId) : null;
    state.editingEdgeId = edge ? edge.edgeId : null;

    const optionsHtml = state.persons
      .map((p) => `<option value="${escapeHtml(p.personId)}">${escapeHtml(p.name)}</option>`)
      .join('');
    $('edge-source-select').innerHTML = optionsHtml;
    $('edge-target-select').innerHTML = optionsHtml;

    if (edge) {
      $('edge-modal-title').textContent = '編輯人物關係連線';
      $('edge-source-select').value = edge.sourcePersonId;
      $('edge-target-select').value = edge.targetPersonId;
      $('edge-label-input').value = edge.relationLabel || '';
      $('btn-delete-edge').classList.remove('hidden');
    } else {
      $('edge-modal-title').textContent = '新增人物關係連線';
      const defaultSource = (opts && opts.sourcePersonId) || state.persons[0].personId;
      const defaultTarget =
        state.persons.find((p) => p.personId !== defaultSource)?.personId || state.persons[0].personId;
      $('edge-source-select').value = defaultSource;
      $('edge-target-select').value = defaultTarget;
      $('edge-label-input').value = '';
      $('btn-delete-edge').classList.add('hidden');
    }

    syncPresetPillsActive($('edge-label-input').value);
    openModal('modal-edge');
  }

  function syncPresetPillsActive(labelVal) {
    document.querySelectorAll('#edge-preset-buttons .preset-pill').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.rel === String(labelVal || '').trim());
    });
  }

  async function handleSaveEdge() {
    const sourcePersonId = $('edge-source-select').value;
    const targetPersonId = $('edge-target-select').value;
    const relationLabel = $('edge-label-input').value.trim();

    if (!sourcePersonId || !targetPersonId) {
      showToast('請選擇兩位人物', 'warn');
      return;
    }
    if (sourcePersonId === targetPersonId) {
      showToast('兩端不可選擇同一位人物', 'warn');
      return;
    }
    if (!relationLabel) {
      showToast('請選擇或輸入關係名稱', 'warn');
      $('edge-label-input').focus();
      return;
    }

    try {
      const existing = state.editingEdgeId
        ? state.edges.find((e) => e.edgeId === state.editingEdgeId)
        : null;
      const res = await API.saveEdge({
        edgeId: state.editingEdgeId || undefined,
        sourcePersonId,
        targetPersonId,
        relationLabel,
        createdAt: existing ? existing.createdAt : undefined
      });
      const saved = res.edge;
      const idx = state.edges.findIndex((e) => e.edgeId === saved.edgeId);
      if (idx === -1) {
        state.edges.push(saved);
      } else {
        state.edges[idx] = saved;
      }
      persistCache();
      closeModal('modal-edge');

      if (state.currentView === 'graph') {
        renderGraphView(false);
        if (state.selectedGraphPersonId) showGraphNodeCard(state.selectedGraphPersonId);
      } else if (state.currentView === 'person' && state.editingPersonId) {
        renderPersonLinkedEdges(state.editingPersonId);
      }
      showToast(res.synced ? '關係連線已儲存並同步至雲端' : '關係連線已儲存於本地', 'success');
    } catch (err) {
      showToast(err.message || '儲存關係連線失敗', 'error');
    }
  }

  async function handleDeleteEdge() {
    if (!state.editingEdgeId) return;
    if (!confirm('確定要刪除這條關係連線嗎？')) return;

    try {
      await API.deleteEdge(state.editingEdgeId);
      state.edges = state.edges.filter((e) => e.edgeId !== state.editingEdgeId);
      persistCache();
      closeModal('modal-edge');

      if (state.currentView === 'graph') {
        renderGraphView(false);
        if (state.selectedGraphPersonId) showGraphNodeCard(state.selectedGraphPersonId);
      } else if (state.currentView === 'person' && state.editingPersonId) {
        renderPersonLinkedEdges(state.editingPersonId);
      }
      showToast('已刪除關係連線', 'success');
    } catch (err) {
      showToast(err.message || '刪除關係連線失敗', 'error');
    }
  }

  function renderCustomClustersModalList() {
    const list = $('custom-clusters-list');
    if (state.customClusters.length === 0) {
      list.innerHTML = '<p class="form-hint">尚無自訂分群規則。</p>';
      return;
    }

    list.innerHTML = state.customClusters
      .map((c) => {
        const fieldName = FIELD_LABELS[c.field] || c.field;
        const opName = c.operator === 'equals' ? '等於' : '包含';
        return `
          <div class="manage-row">
            <div style="display:flex;align-items:center;gap:10px;">
              <span style="width:14px;height:14px;border-radius:50%;background:${escapeHtml(c.color || '#2563eb')};flex-shrink:0;"></span>
              <div>
                <strong>${escapeHtml(c.name)}</strong>
                <div class="form-hint">${escapeHtml(fieldName)} ${opName}「${escapeHtml(c.value)}」</div>
              </div>
            </div>
            <button type="button" class="btn btn-danger-outline btn-xs btn-del-cluster" data-del-cluster="${escapeHtml(c.id)}">刪除</button>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('.btn-del-cluster').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delCluster;
        state.customClusters = state.customClusters.filter((c) => c.id !== id);
        API.saveCustomClusters(state.customClusters);
        if (state.clusterMode === `custom:${id}`) {
          state.clusterMode = 'none';
        }
        renderCustomClustersModalList();
        if (state.currentView === 'graph') {
          renderGraphView(false);
        } else {
          refreshGraphClusterDropdown();
        }
      });
    });
  }

  function handleSaveCustomCluster() {
    const name = $('cluster-name-input').value.trim();
    const field = $('cluster-field-select').value;
    const operator = $('cluster-operator-select').value;
    const value = $('cluster-value-input').value.trim();

    if (!name || !value) {
      showToast('請輸入群組名稱與條件關鍵字', 'warn');
      return;
    }

    const newCluster = {
      id: API.generateLocalId('cl'),
      name,
      color: state.selectedClusterColor || '#2563eb',
      field,
      operator,
      value
    };

    state.customClusters.push(newCluster);
    API.saveCustomClusters(state.customClusters);
    state.clusterMode = `custom:${newCluster.id}`;

    $('cluster-name-input').value = '';
    $('cluster-value-input').value = '';
    renderCustomClustersModalList();
    if (state.currentView === 'graph') {
      renderGraphView(false);
    }
    showToast(`已新增自訂分群「${name}」`, 'success');
  }

  /* ==================== Settings & Backup ==================== */

  function updateSettingsStats() {
    $('settings-count-persons').textContent = String(state.persons.length);
    $('settings-count-edges').textContent = String(state.edges.length);
    $('settings-count-records').textContent = String(state.records.length);
    $('settings-last-sync').textContent = state.lastSyncedAt || '尚未同步';
  }

  function renderSettingsView() {
    const gasUrl = API.getGasUrl();
    $('input-gas-url').value = gasUrl;
    $('input-line-app-url').value = API.getLineAppUrl();
    $('settings-setup-banner').classList.toggle('hidden', Boolean(gasUrl));
    updateSettingsStats();
  }

  async function handleSaveAndTestGasUrl() {
    const url = $('input-gas-url').value.trim();
    const statusEl = $('gas-connection-status');

    if (!url) {
      showToast('請貼入 GAS Web App URL', 'warn');
      return;
    }

    const btn = $('btn-save-gas-url');
    btn.disabled = true;
    statusEl.className = 'status-callout';
    statusEl.textContent = '正在連線測試並同步資料...';
    statusEl.classList.remove('hidden');

    try {
      const data = await API.fetchAllData(url);
      API.setGasUrl(url);
      state.persons = data.persons;
      state.edges = data.edges;
      state.records = data.records;
      state.lastSyncedAt = data.lastSyncedAt;
      state.serverDate = data.serverDate;
      persistCache();

      statusEl.className = 'status-callout is-success';
      statusEl.textContent = `連線成功！已載入 ${data.persons.length} 位人物、${data.edges.length} 條關係、${data.records.length} 筆紀錄。`;
      setSyncPill('synced', '已同步雲端');
      $('settings-setup-banner').classList.add('hidden');
      updateSettingsStats();
      showToast('GAS 雲端設定已儲存並完成同步', 'success');
    } catch (err) {
      statusEl.className = 'status-callout is-error';
      statusEl.textContent = `連線測試失敗：${err.message}`;
      showToast(err.message || '連線測試失敗', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function handleExportBackup() {
    const jsonStr = API.exportBackupJson({
      persons: state.persons,
      edges: state.edges,
      records: state.records,
      savedChips: state.savedChips,
      customClusters: state.customClusters
    });
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `personal-crm-backup-${API.getTodayDateStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('已下載完整 JSON 備份檔', 'success');
  }

  async function handleImportBackupFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const imported = API.parseImportBackupJson(text);

      state.persons = imported.persons;
      state.edges = imported.edges;
      state.records = imported.records;
      if (imported.savedChips) {
        state.savedChips = imported.savedChips;
        API.saveSavedChips(state.savedChips);
      }
      if (imported.customClusters) {
        state.customClusters = imported.customClusters;
        API.saveCustomClusters(state.customClusters);
      }
      persistCache();

      const shouldPushGas = $('checkbox-import-push-gas').checked && Boolean(API.getGasUrl());
      if (shouldPushGas) {
        showToast('正在將匯入資料同步至 GAS 雲端...', 'warn');
        for (const p of state.persons) {
          await API.postAction({ action: 'savePerson', person: p });
        }
        for (const e of state.edges) {
          await API.postAction({ action: 'saveEdge', edge: e });
        }
        for (const r of state.records) {
          await API.postAction({ action: 'saveRecord', record: r });
        }
        state.lastSyncedAt = new Date().toLocaleString('zh-TW', { hour12: false });
        persistCache();
        setSyncPill('synced', '已同步雲端');
        showToast('JSON 備份已匯入並同步至 Google 試算表', 'success');
      } else {
        showToast('JSON 備份已成功匯入本地快取', 'success');
      }
    } catch (err) {
      showToast(err.message || '匯入 JSON 失敗', 'error');
    }
  }

  /* ==================== Event Bindings ==================== */

  function bindEvents() {
    // Navigation
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.nav));
    });
    $('btn-brand-home').addEventListener('click', () => switchView('home'));
    $('sync-status-pill').addEventListener('click', () => switchView('settings'));
    $('btn-home-sync').addEventListener('click', () => syncFromCloud(false));

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (evt) => {
        if (evt.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Home search & sort
    $('home-search-input').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      $('btn-clear-search').classList.toggle('hidden', !state.searchQuery);
      renderHomeView();
    });
    $('btn-clear-search').addEventListener('click', () => {
      state.searchQuery = '';
      $('home-search-input').value = '';
      $('btn-clear-search').classList.add('hidden');
      renderHomeView();
    });
    $('home-sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderHomeView();
    });
    $('btn-new-person').addEventListener('click', () => openPersonDossier(null));
    $('btn-empty-add-person').addEventListener('click', () => openPersonDossier(null));

    // Dual-track chip modals
    $('btn-open-add-chip').addEventListener('click', () => {
      setAddChipTrack('filter');
      openModal('modal-add-chip');
    });
    $('tab-track-filter').addEventListener('click', () => setAddChipTrack('filter'));
    $('tab-track-keyword').addEventListener('click', () => setAddChipTrack('keyword'));
    $('btn-save-chip').addEventListener('click', handleSaveChip);
    $('btn-open-manage-chips').addEventListener('click', () => {
      renderManageChipsModal();
      openModal('modal-manage-chips');
    });

    // Person view actions
    $('btn-person-back').addEventListener('click', () => switchView('home'));
    $('btn-save-person').addEventListener('click', () => saveCurrentPerson(false));
    $('btn-delete-person').addEventListener('click', handleDeleteCurrentPerson);
    $('btn-duplicate-person').addEventListener('click', () => {
      if (state.editingPersonId) duplicatePerson(state.editingPersonId);
    });
    $('btn-line-analyze').addEventListener('click', () => {
      if (state.editingPersonId) jumpToLineAnalyzer(state.editingPersonId);
    });
    $('btn-person-open-graph').addEventListener('click', () => switchView('graph'));

    // Live reactive closeness <-> isUnfamiliar linkage
    document.querySelectorAll('input[name="closeness"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.value === '不熟') {
          $('input-is-unfamiliar').checked = true;
        } else {
          state.lastNonUnfamiliarCloseness = radio.value;
          $('input-is-unfamiliar').checked = false;
        }
        refreshPersonHeaderStatus();
      });
    });

    $('input-is-unfamiliar').addEventListener('change', (e) => {
      if (e.target.checked) {
        setSelectedCloseness('不熟');
      } else if (getSelectedCloseness() === '不熟') {
        setSelectedCloseness(state.lastNonUnfamiliarCloseness || '一般朋友');
      }
      refreshPersonHeaderStatus();
    });

    $('input-name').addEventListener('input', () => {
      refreshPersonHeaderStatus();
      refreshPersonAvatarPreview();
    });

    // Custom important dates
    $('btn-add-custom-date').addEventListener('click', () => {
      state.editingCustomDates.push({
        id: API.generateLocalId('cd'),
        hasYear: true,
        dateStr: '',
        label: ''
      });
      renderCustomDatesEditor();
    });

    // Records composers
    $('btn-add-interaction').addEventListener('click', async () => {
      const content = $('input-interaction-content').value.trim();
      const dateStr = $('input-interaction-date').value;
      if (!content) {
        showToast('請輸入互動事件內容', 'warn');
        return;
      }
      await saveOrUpdateRecord({
        personId: state.editingPersonId,
        recordType: 'interaction',
        hasDate: Boolean(dateStr),
        dateStr,
        content,
        sourceApp: 'crm'
      });
      $('input-interaction-content').value = '';
    });

    $('checkbox-intel-has-date').addEventListener('change', (e) => {
      $('intel-date-wrapper').classList.toggle('hidden', !e.target.checked);
    });

    $('btn-add-intel').addEventListener('click', async () => {
      const content = $('input-intel-content').value.trim();
      const hasDate = $('checkbox-intel-has-date').checked;
      const dateStr = hasDate ? $('input-intel-date').value : '';
      if (!content) {
        showToast('請輸入情報內容', 'warn');
        return;
      }
      await saveOrUpdateRecord({
        personId: state.editingPersonId,
        recordType: 'intel',
        hasDate,
        dateStr,
        content,
        sourceApp: 'crm'
      });
      $('input-intel-content').value = '';
    });

    // Graph controls
    $('graph-cluster-select').addEventListener('change', (e) => {
      state.clusterMode = e.target.value;
      renderGraphView(true);
    });
    $('btn-open-custom-cluster').addEventListener('click', () => {
      renderCustomClustersModalList();
      openModal('modal-custom-cluster');
    });
    $('btn-open-add-edge').addEventListener('click', () => openEdgeModal({}));
    $('btn-graph-relayout').addEventListener('click', () => GRAPH.relayout());
    $('btn-graph-fit').addEventListener('click', () => GRAPH.fit());
    $('btn-graph-zoom-in').addEventListener('click', () => GRAPH.zoomBy(1.25));
    $('btn-graph-zoom-out').addEventListener('click', () => GRAPH.zoomBy(0.8));

    // Graph node card
    $('btn-node-card-close').addEventListener('click', hideGraphNodeCard);
    $('btn-node-open-profile').addEventListener('click', () => {
      if (state.selectedGraphPersonId) openPersonDossier(state.selectedGraphPersonId);
    });
    $('btn-node-add-edge').addEventListener('click', () => {
      if (state.selectedGraphPersonId) openEdgeModal({ sourcePersonId: state.selectedGraphPersonId });
    });

    // Edge modal
    document.querySelectorAll('#edge-preset-buttons .preset-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('edge-label-input').value = btn.dataset.rel;
        syncPresetPillsActive(btn.dataset.rel);
      });
    });
    $('edge-label-input').addEventListener('input', (e) => {
      syncPresetPillsActive(e.target.value);
    });
    $('btn-save-edge').addEventListener('click', handleSaveEdge);
    $('btn-delete-edge').addEventListener('click', handleDeleteEdge);

    // Custom cluster modal
    document.querySelectorAll('#cluster-color-palette .color-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        document
          .querySelectorAll('#cluster-color-palette .color-swatch')
          .forEach((s) => s.classList.remove('is-active'));
        sw.classList.add('is-active');
        state.selectedClusterColor = sw.dataset.color;
      });
    });
    $('btn-save-custom-cluster').addEventListener('click', handleSaveCustomCluster);

    // LINE handoff modal
    $('btn-line-handoff-copy').addEventListener('click', async () => {
      await copyTextToClipboard($('line-handoff-preview').value);
      showToast('已再次複製 JSON', 'success');
    });
    $('btn-line-handoff-goto-settings').addEventListener('click', () => {
      closeModal('modal-line-handoff');
      switchView('settings');
    });

    // Settings & Backup
    $('btn-save-gas-url').addEventListener('click', handleSaveAndTestGasUrl);
    $('btn-clear-gas-url').addEventListener('click', () => {
      API.setGasUrl('');
      $('input-gas-url').value = '';
      $('gas-connection-status').classList.add('hidden');
      setSyncPill('', '未連線（僅本地）');
      renderSettingsView();
      showToast('已清除 GAS 網址', 'warn');
    });
    $('btn-save-line-app-url').addEventListener('click', () => {
      const val = $('input-line-app-url').value.trim();
      API.setLineAppUrl(val);
      showToast(val ? '已儲存 LINE 對話分析 App 網址' : '已清除跳轉網址', 'success');
    });
    $('btn-settings-sync-now').addEventListener('click', () => syncFromCloud(false));
    $('btn-export-json').addEventListener('click', handleExportBackup);
    $('btn-trigger-import').addEventListener('click', () => $('input-import-json').click());
    $('input-import-json').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleImportBackupFile(file);
      e.target.value = '';
    });

    setupCropperEvents();
  }

  /* ==================== Initialization ==================== */

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function init() {
    registerServiceWorker();
    populateYmdSelects();

    // 0.1 秒極速讀取本地快取
    const cached = API.loadCache();
    state.persons = cached.persons;
    state.edges = cached.edges;
    state.records = cached.records;
    state.lastSyncedAt = cached.lastSyncedAt;
    state.serverDate = cached.serverDate;
    state.savedChips = API.loadSavedChips();
    state.customClusters = API.loadCustomClusters();
    state.graphPositions = API.loadGraphPositions();

    updateDatalists();
    bindEvents();

    const gasUrl = API.getGasUrl();
    if (!gasUrl) {
      setSyncPill('', '尚未設定雲端');
      switchView('settings');
    } else {
      setSyncPill('synced', '本地快取');
      switchView('home');
      // 背景同步最新雲端資料
      syncFromCloud(true);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
