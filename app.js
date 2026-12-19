(function (global) {
  'use strict';

  const API = global.CRM_API;
  const GRAPH = global.CRM_GRAPH;
  const LINE = global.CRM_LINE;
  const IMPORTER = global.CRM_IMPORT;

  const CLOSENESS_ORDER = {
    摯友: 1,
    好友: 2,
    一般朋友: 3,
    點頭之交: 4,
    不熟: 5
  };

  const FIELD_LABELS = {
    company: '公司',
    closeness: '親近程度',
    isCoreNetwork: '是否核心人脈',
    region: '地區',
    jobTitle: '職稱',
    metOccasion: '認識場合',
    communicationStyle: '溝通風格與偏好',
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
    datesFilter: 'all', // 'all' | '30d' | 'birthday' | 'custom'
    editingPersonId: null,
    personViewMode: 'view', // 'view' | 'edit'
    isCreatingNewPerson: false,
    editingAvatarBase64: '',
    editingCustomDates: [],
    lastNonUnfamiliarCloseness: '一般朋友',
    editingRecordId: null,
    selectedGraphPersonId: null,
    editingEdgeId: null,
    clusterMode: 'none',
    hideIsolatedNodes: false,
    graphConnectMode: {
      active: false,
      sourcePersonId: null
    },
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
    },
    lineAnalyzer: {
      entryMode: 'quick', // 'quick' | 'person'
      lockedPersonId: null,
      modeBSelectedPersonId: '',
      aiMode: 'api', // 'api' | 'prompt'
      images: [],
      result: null,
      selectedProfileSugKeys: [],
      profileFieldRows: [],
      classifyTab: 'existing',
      classifySelectedPersonId: null
    },
    jsonImport: {
      entryMode: 'home', // 'home' | 'person'
      lockedPersonId: null,
      targetMode: 'create', // 'update' | 'create'
      selectedPersonId: '',
      parsed: null,
      plan: null,
      matchReason: ''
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
    return person.closeness === '不熟' || Boolean(person.isUnfamiliar);
  }

  function isPersonCore(person) {
    return Boolean(person && person.isCoreNetwork);
  }

  function isPersonBestFriend(person) {
    return Boolean(person && person.closeness === '摯友');
  }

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
    const prevView = state.currentView;
    if (prevView === 'graph' && viewName !== 'graph') {
      exitGraphConnectMode(true);
      hideGraphNodeCard();
    }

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
    } else if (viewName === 'dates') {
      renderDatesView();
    } else if (viewName === 'graph') {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (state.currentView === 'graph') {
            renderGraphView(false);
          }
        });
      });
    } else if (viewName === 'settings') {
      renderSettingsView();
    } else if (viewName === 'line') {
      renderLineAnalyzerView();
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
      } else if (state.currentView === 'dates') {
        renderDatesView();
      } else if (state.currentView === 'graph') {
        renderGraphView(false);
      } else if (state.currentView === 'person' && state.editingPersonId) {
        const refreshed = state.persons.find((p) => p.personId === state.editingPersonId);
        if (refreshed) {
          if (state.personViewMode === 'view') {
            renderPersonViewMode(refreshed);
          }
          renderPersonRecords(refreshed.personId);
          renderPersonLinkedEdges(refreshed.personId);
        }
      } else if (state.currentView === 'settings') {
        renderSettingsView();
      } else if (state.currentView === 'line' && state.lineAnalyzer.aiMode === 'prompt') {
        renderModeBPersonSelect();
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

    const field = chip.field || 'company';
    const op = chip.operator || 'equals';
    const targetVal = String(chip.value || '').trim().toLowerCase();

    if (field === 'isCoreNetwork') {
      const actual = isPersonCore(person) ? 'true' : 'false';
      const wantTrue =
        targetVal === 'true' || targetVal === '1' || targetVal === '是' || targetVal === '核心' || targetVal === '核心人脈';
      return op === 'notContains'
        ? actual !== (wantTrue ? 'true' : 'false')
        : actual === (wantTrue ? 'true' : 'false');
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
        const isBestFriend = isPersonBestFriend(p);
        const isCore = isPersonCore(p);
        const closeness = p.closeness || '一般朋友';
        const updatedDate = formatDateOnly(p.updatedAt) || '尚未記錄';
        const hasReminder = Boolean(String(p.nextMeetupReminder || '').trim());
        const companyText = String(p.company || '').trim();

        const cardClasses = ['person-card'];
        if (isCore) cardClasses.push('is-core-card');
        else if (isBestFriend) cardClasses.push('is-bestfriend-card');

        const avatarClasses = ['avatar-circle'];
        if (isCore) avatarClasses.push('is-core-avatar');
        else if (isBestFriend) avatarClasses.push('is-bestfriend-avatar');

        return `
          <article class="${cardClasses.join(' ')}" data-person-id="${escapeHtml(p.personId)}">
            ${
              hasReminder
                ? `<span class="card-reminder-pin" title="下次見面提醒：${escapeHtml(p.nextMeetupReminder)}">📌</span>`
                : ''
            }
            <div class="person-card-top">
              <div class="${avatarClasses.join(' ')}">
                ${renderAvatarHtml(p)}
              </div>
              <div class="person-card-title-block" style="${hasReminder ? 'padding-right:24px;' : ''}">
                <div class="person-card-name-row">
                  <h3 class="person-card-name">${escapeHtml(p.name || '未命名')}${p.nickname ? ` <span class="person-card-nickname">(${escapeHtml(p.nickname)})</span>` : ''}</h3>
                </div>
                <div class="person-card-badges">
                  <span class="badge-closeness" data-level="${escapeHtml(closeness)}">${escapeHtml(closeness)}</span>
                  ${isCore ? '<span class="badge-core-network">⭐ 核心人脈</span>' : ''}
                </div>
              </div>
            </div>

            ${companyText ? `<div class="person-card-company">🏢 ${escapeHtml(companyText)}</div>` : ''}

            <div class="person-card-footer">
              <span class="updated-at-label">${escapeHtml(updatedDate)}</span>
              <button type="button" class="btn btn-outline btn-card-copy-icon btn-card-duplicate" data-dup-id="${escapeHtml(p.personId)}" title="複製此人物" aria-label="複製此人物">
                📋
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.person-card').forEach((card) => {
      card.addEventListener('click', (evt) => {
        if (evt.target.closest('.btn-card-duplicate')) return;
        openPersonDossier(card.dataset.personId, 'view');
      });
    });

    grid.querySelectorAll('.btn-card-duplicate').forEach((btn) => {
      btn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        duplicatePerson(btn.dataset.dupId);
      });
    });
  }

  /* ==================== Important Dates View ==================== */

  function computeNextAnnualOccurrence(todayStart, month, day, sourceYear) {
    const curYear = todayStart.getFullYear();
    let candidate = new Date(curYear, month - 1, day);
    // 若遇 2/29 於平年溢位至 3/1，仍保留貼近日期
    if (candidate < todayStart) {
      candidate = new Date(curYear + 1, month - 1, day);
    }
    const diffMs = candidate.getTime() - todayStart.getTime();
    const daysUntil = Math.round(diffMs / 86400000);
    const nthYear = sourceYear && Number(sourceYear) > 1900 ? candidate.getFullYear() - Number(sourceYear) : null;
    return { nextDate: candidate, daysUntil, nthYear };
  }

  function buildUpcomingDatesList() {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const items = [];

    state.persons.forEach((p) => {
      // 1. 生日
      const bm = Number(p.bdayMonth);
      const bd = Number(p.bdayDay);
      if (bm >= 1 && bm <= 12 && bd >= 1 && bd <= 31) {
        const { nextDate, daysUntil, nthYear } = computeNextAnnualOccurrence(
          todayStart,
          bm,
          bd,
          p.bdayYear
        );
        const mm = String(bm).padStart(2, '0');
        const dd = String(bd).padStart(2, '0');
        items.push({
          kind: 'birthday',
          person: p,
          title: '🎂 生日',
          displayDate: `${nextDate.getFullYear()}-${mm}-${dd}`,
          detail: nthYear && nthYear > 0 ? `即將滿 ${nthYear} 歲` : `${bm} 月 ${bd} 日`,
          daysUntil
        });
      }

      // 2. 自訂重要日期
      let customDates = [];
      try {
        const parsed = JSON.parse(p.customDatesJson || '[]');
        if (Array.isArray(parsed)) customDates = parsed;
      } catch (e) {
        customDates = [];
      }

      customDates.forEach((cd) => {
        const raw = String((cd && cd.dateStr) || '').trim();
        if (!raw) return;
        const label = String(cd.label || '自訂重要日期').trim();

        const fullMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const mdMatch = raw.match(/^(\d{2})-(\d{2})$/);

        if (fullMatch) {
          const y = Number(fullMatch[1]);
          const m = Number(fullMatch[2]);
          const d = Number(fullMatch[3]);
          const exactDate = new Date(y, m - 1, d);
          if (exactDate >= todayStart) {
            const daysUntil = Math.round((exactDate.getTime() - todayStart.getTime()) / 86400000);
            items.push({
              kind: 'custom',
              person: p,
              title: `🗓️ ${label}`,
              displayDate: raw,
              detail: '預定日期',
              daysUntil
            });
          } else {
            const { nextDate, daysUntil, nthYear } = computeNextAnnualOccurrence(
              todayStart,
              m,
              d,
              y
            );
            items.push({
              kind: 'custom',
              person: p,
              title: `🗓️ ${label}`,
              displayDate: `${nextDate.getFullYear()}-${fullMatch[2]}-${fullMatch[3]}`,
              detail: nthYear && nthYear > 0 ? `第 ${nthYear} 週年（原 ${raw}）` : raw,
              daysUntil
            });
          }
        } else if (mdMatch) {
          const m = Number(mdMatch[1]);
          const d = Number(mdMatch[2]);
          const { nextDate, daysUntil } = computeNextAnnualOccurrence(todayStart, m, d, null);
          items.push({
            kind: 'custom',
            person: p,
            title: `🗓️ ${label}`,
            displayDate: `${nextDate.getFullYear()}-${mdMatch[1]}-${mdMatch[2]}`,
            detail: `每年 ${m} 月 ${d} 日`,
            daysUntil
          });
        }
      });
    });

    items.sort((a, b) => {
      if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
      return String(a.person.name || '').localeCompare(String(b.person.name || ''), 'zh-Hant');
    });

    return items;
  }

  function renderDatesView() {
    const bar = $('dates-filter-bar');
    if (bar) {
      bar.querySelectorAll('[data-date-filter]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.dateFilter === state.datesFilter);
      });
    }

    let items = buildUpcomingDatesList();
    if (state.datesFilter === '30d') {
      items = items.filter((it) => it.daysUntil <= 30);
    } else if (state.datesFilter === 'birthday') {
      items = items.filter((it) => it.kind === 'birthday');
    } else if (state.datesFilter === 'custom') {
      items = items.filter((it) => it.kind === 'custom');
    }

    const listEl = $('important-dates-list');
    const emptyEl = $('dates-empty-state');

    if (items.length === 0) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    listEl.innerHTML = items
      .map((it) => {
        const p = it.person;
        const isCore = isPersonCore(p);
        const isBestFriend = isPersonBestFriend(p);

        let badgeClass = 'date-countdown-badge';
        let badgeText = `${it.daysUntil} 天後`;
        if (it.daysUntil === 0) {
          badgeClass += ' is-today';
          badgeText = '🎉 今天！';
        } else if (it.daysUntil === 1) {
          badgeClass += ' is-soon';
          badgeText = '⏰ 明天';
        } else if (it.daysUntil <= 7) {
          badgeClass += ' is-soon';
        } else if (it.daysUntil <= 30) {
          badgeClass += ' is-month';
        }

        const cardHighlightClass = isCore
          ? 'is-core-card'
          : isBestFriend
            ? 'is-bestfriend-card'
            : '';
        const avatarClasses = ['avatar-circle'];
        if (isCore) avatarClasses.push('is-core-avatar');
        else if (isBestFriend) avatarClasses.push('is-bestfriend-avatar');

        return `
          <div class="date-reminder-card ${cardHighlightClass}" data-date-pid="${escapeHtml(p.personId)}">
            <div class="date-reminder-left">
              <div class="${avatarClasses.join(' ')}" style="width:42px;height:42px;font-size:0.9rem;">
                ${renderAvatarHtml(p)}
              </div>
              <div class="date-reminder-info">
                <div class="date-reminder-title">
                  <span>${escapeHtml(p.name || '未命名')}</span>
                  <span class="badge-closeness" data-level="${escapeHtml(p.closeness || '一般朋友')}">${escapeHtml(p.closeness || '一般朋友')}</span>
                  ${isCore ? '<span class="badge-core-network">⭐ 核心人脈</span>' : ''}
                </div>
                <div class="date-reminder-sub">
                  <strong>${escapeHtml(it.title)}</strong> · ${escapeHtml(it.displayDate)}${it.detail ? `（${escapeHtml(it.detail)}）` : ''}
                </div>
              </div>
            </div>
            <span class="${badgeClass}">${escapeHtml(badgeText)}</span>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.date-reminder-card').forEach((card) => {
      card.addEventListener('click', () => {
        openPersonDossier(card.dataset.datePid, 'view');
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

  /* ==================== Person Dossier: View Mode & Edit Mode ==================== */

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
    let nameVal;
    let closeness;
    let isCore;
    let isBestFriend;

    if (state.personViewMode === 'edit') {
      closeness = getSelectedCloseness();
      isCore = $('input-is-core-network').checked;
      isBestFriend = closeness === '摯友';
      nameVal = $('input-name').value.trim();
    } else {
      const p = state.persons.find((x) => x.personId === state.editingPersonId);
      closeness = (p && p.closeness) || '一般朋友';
      isCore = p ? isPersonCore(p) : false;
      isBestFriend = p ? isPersonBestFriend(p) : false;
      nameVal = (p && p.name) || '';
    }

    $('person-view-title').textContent = state.isCreatingNewPerson
      ? nameVal || '新增人物檔案'
      : nameVal || '人物檔案';

    const cBadge = $('person-header-closeness-badge');
    cBadge.textContent = closeness;
    cBadge.dataset.level = closeness;

    $('person-header-core-badge').classList.toggle('hidden', !isCore);
    if ($('person-avatar-preview')) {
      $('person-avatar-preview').classList.toggle('is-core-avatar', isCore);
      $('person-avatar-preview').classList.toggle('is-bestfriend-avatar', !isCore && isBestFriend);
    }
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

  function updateAccordionBadges() {
    const l2Fields = [
      $('input-food-likes-dislikes').value.trim(),
      $('input-interests').value.trim(),
      $('input-favorite-things-and-gifts').value.trim(),
      $('input-social-taboos').value.trim()
    ];
    const l2Count = l2Fields.filter(Boolean).length;
    $('accordion-layer-2-badge').textContent = l2Count > 0 ? `已填 ${l2Count} / 4 項` : '未填寫';

    const l3Fields = [
      $('input-family-relations').value.trim(),
      $('input-recent-goals-and-worries').value.trim()
    ];
    const l3Count = l3Fields.filter(Boolean).length;
    $('accordion-layer-3-badge').textContent = l3Count > 0 ? `已填 ${l3Count} / 2 項` : '未填寫';
  }

  function formatYmdDisplay(y, m, d) {
    const parts = [];
    if (y) parts.push(`${y}年`);
    if (m) parts.push(`${Number(m)}月`);
    if (d) parts.push(`${Number(d)}日`);
    return parts.join('');
  }

  function syncInlineMeetupReminderUI(text) {
    const val = String(text || '').trim();
    $('input-inline-meetup-reminder').value = val;
    $('btn-clear-meetup-reminder').classList.toggle('hidden', !val);
  }

  function renderPersonViewMode(person) {
    if (!person) return;

    syncInlineMeetupReminderUI(person.nextMeetupReminder);

    const detailsEl = $('person-view-details');
    const isBestFriend = isPersonBestFriend(person);
    const isCore = isPersonCore(person);
    const cardsHtml = [];

    // 1. 第一層（僅呈現非空欄位）
    const metDate = formatYmdDisplay(person.metYear, person.metMonth, person.metDay);
    const metText = [person.metOccasion, metDate].filter(Boolean).join(' · ');
    const bdayText = formatYmdDisplay(person.bdayYear, person.bdayMonth, person.bdayDay);

    let customDates = [];
    try {
      const parsed = JSON.parse(person.customDatesJson || '[]');
      if (Array.isArray(parsed)) {
        customDates = parsed.filter((d) => d && (d.dateStr || d.label));
      }
    } catch (e) {
      customDates = [];
    }
    const customDatesText = customDates
      .map((d) => [d.dateStr, d.label].filter(Boolean).join(' — '))
      .join('\n');

    const layer1Items = [
      { label: '公司 / 職稱', val: [person.company, person.jobTitle].filter(Boolean).join(' · ') },
      { label: '居住 / 活動地區', val: person.region },
      { label: '認識場合與時間', val: metText },
      { label: '生日', val: bdayText },
      { label: '自訂重要日期', val: customDatesText, span2: true },
      { label: '外貌或性格特徵', val: person.appearancePersonality, span2: true },
      { label: '溝通風格與偏好', val: person.communicationStyle, span2: true }
    ].filter((item) => String(item.val || '').trim() !== '');

    const avatarClasses = ['view-avatar-md'];
    if (isCore) avatarClasses.push('is-core-avatar');
    else if (isBestFriend) avatarClasses.push('is-bestfriend-avatar');

    cardsHtml.push(`
      <div class="dossier-card">
        <div class="view-profile-header-block">
          <div class="${avatarClasses.join(' ')}">
            ${renderAvatarHtml(person)}
          </div>
          <div>
            <h2 style="margin:0;font-size:1.2rem;">${escapeHtml(person.name || '未命名')}</h2>
            ${person.nickname ? `<div class="form-hint" style="font-size:0.88rem;">暱稱 / 英文名：${escapeHtml(person.nickname)}</div>` : ''}
          </div>
        </div>
        ${
          layer1Items.length > 0
            ? `<div class="view-field-grid">
                ${layer1Items
                  .map(
                    (it) => `
                  <div class="view-field-item ${it.span2 ? 'span-2' : ''}">
                    <span class="view-field-label">${escapeHtml(it.label)}</span>
                    <span class="view-field-value">${escapeHtml(it.val)}</span>
                  </div>
                `
                  )
                  .join('')}
              </div>`
            : '<p class="form-hint">尚無更多基礎識別資料，可點擊右上角「✏️ 編輯檔案」補充。</p>'
        }
      </div>
    `);

    // 2. 第二層：喜好與雷區（全部空白則整個區塊自動隱藏）
    const layer2Items = [
      { label: '飲食偏好與禁忌', val: person.foodLikesDislikes },
      { label: '興趣與休閒', val: person.interests },
      { label: '喜歡的事物與送禮線索', val: person.favoriteThingsAndGifts },
      { label: '社交地雷', val: person.socialTaboos }
    ].filter((item) => String(item.val || '').trim() !== '');

    if (layer2Items.length > 0) {
      cardsHtml.push(`
        <div class="dossier-card">
          <div class="dossier-card-head">
            <span class="layer-pill layer-pill-teal">第二層</span>
            <h2>喜好與雷區</h2>
          </div>
          <div class="view-field-grid">
            ${layer2Items
              .map(
                (it) => `
              <div class="view-field-item">
                <span class="view-field-label">${escapeHtml(it.label)}</span>
                <span class="view-field-value">${escapeHtml(it.val)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `);
    }

    // 3. 第三層：深度動態與關聯連線（若皆為空白則自動隱藏）
    const layer3Items = [
      { label: '家庭與重要關係', val: person.familyRelations },
      { label: '近期目標與煩惱', val: person.recentGoalsAndWorries }
    ].filter((item) => String(item.val || '').trim() !== '');

    const personMap = {};
    state.persons.forEach((p) => {
      personMap[p.personId] = p;
    });
    const relatedEdges = state.edges.filter(
      (e) => e.sourcePersonId === person.personId || e.targetPersonId === person.personId
    );

    if (layer3Items.length > 0 || relatedEdges.length > 0) {
      cardsHtml.push(`
        <div class="dossier-card">
          <div class="dossier-card-head">
            <span class="layer-pill layer-pill-purple">第三層</span>
            <h2>深度動態與關聯脈絡</h2>
          </div>
          ${
            layer3Items.length > 0
              ? `<div class="view-field-grid">
                  ${layer3Items
                    .map(
                      (it) => `
                    <div class="view-field-item">
                      <span class="view-field-label">${escapeHtml(it.label)}</span>
                      <span class="view-field-value">${escapeHtml(it.val)}</span>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
              : ''
          }
          ${
            relatedEdges.length > 0
              ? `<div style="margin-top:${layer3Items.length > 0 ? '12px' : '0'};">
                  <div class="view-field-label" style="margin-bottom:6px;">已建立的人物關係連線</div>
                  <div class="linked-edges-summary">
                    ${relatedEdges
                      .map((edge) => {
                        const otherId =
                          edge.sourcePersonId === person.personId
                            ? edge.targetPersonId
                            : edge.sourcePersonId;
                        const otherName = (personMap[otherId] && personMap[otherId].name) || '(已移除)';
                        return `<button type="button" class="edge-summary-pill" data-view-edge="${escapeHtml(edge.edgeId)}">🔗 ${escapeHtml(edge.relationLabel)} → ${escapeHtml(otherName)}</button>`;
                      })
                      .join('')}
                  </div>
                </div>`
              : ''
          }
        </div>
      `);
    }

    detailsEl.innerHTML = cardsHtml.join('');

    detailsEl.querySelectorAll('[data-view-edge]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openEdgeModal({ edgeId: btn.dataset.viewEdge });
      });
    });
  }

  function setPersonViewMode(mode) {
    state.personViewMode = mode;
    const isEdit = mode === 'edit';

    $('person-view-container').classList.toggle('hidden', isEdit);
    $('person-form').classList.toggle('hidden', !isEdit);

    $('btn-enter-person-edit').classList.toggle('hidden', isEdit);
    $('btn-cancel-person-edit').classList.toggle('hidden', !isEdit);
    $('btn-save-person').classList.toggle('hidden', !isEdit);

    const hideExtra = isEdit && state.isCreatingNewPerson;
    $('btn-line-analyze').classList.toggle('hidden', hideExtra);
    $('btn-person-import-json').classList.toggle('hidden', hideExtra);
    $('btn-duplicate-person').classList.toggle('hidden', hideExtra);
    $('btn-delete-person').classList.toggle('hidden', hideExtra);

    refreshPersonHeaderStatus();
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
      intelList.innerHTML = '<p class="form-hint">儲存人物後即可新增其他情報（亦支援透過「💬 對話分析」自動寫入）。</p>';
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
        ? '<span class="record-source-line">💬 對話分析</span>'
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

  function populatePersonForm(person, isNew) {
    state.editingAvatarBase64 = person.avatarBase64 || '';

    try {
      const parsedDates = JSON.parse(person.customDatesJson || '[]');
      state.editingCustomDates = Array.isArray(parsedDates) ? parsedDates : [];
    } catch (e) {
      state.editingCustomDates = [];
    }

    syncInlineMeetupReminderUI(person.nextMeetupReminder || '');
    $('input-name').value = person.name;
    $('input-nickname').value = person.nickname;
    setSelectedCloseness(person.closeness || '一般朋友');
    $('input-is-core-network').checked = isPersonCore(person);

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
    $('input-communication-style').value = person.communicationStyle || '';

    $('input-food-likes-dislikes').value = person.foodLikesDislikes;
    $('input-interests').value = person.interests;
    $('input-favorite-things-and-gifts').value = person.favoriteThingsAndGifts;
    $('input-social-taboos').value = person.socialTaboos;

    $('input-family-relations').value = person.familyRelations;
    $('input-recent-goals-and-worries').value = person.recentGoalsAndWorries;

    // 編輯模式手風琴預設收合規則：新增人物一律收合；編輯既有資料時該層有內容則展開
    const hasLayer2 = Boolean(
      person.foodLikesDislikes ||
        person.interests ||
        person.favoriteThingsAndGifts ||
        person.socialTaboos
    );
    const hasLayer3 = Boolean(person.familyRelations || person.recentGoalsAndWorries);

    $('accordion-layer-2').open = !isNew && hasLayer2;
    $('accordion-layer-3').open = !isNew && hasLayer3;
    updateAccordionBadges();

    refreshPersonAvatarPreview();
    renderCustomDatesEditor();
    renderPersonLinkedEdges(person.personId);
  }

  function openPersonDossier(personId, startMode) {
    const isNew = !personId;
    const mode = isNew ? 'edit' : startMode || 'view';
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
    populatePersonForm(person, isNew);

    $('person-header-updated-at').textContent = isNew
      ? '最後更新：尚未儲存'
      : `最後更新：${formatDateOnly(person.updatedAt) || API.getTodayDateStr()}`;

    $('input-interaction-date').value = API.getTodayDateStr();
    $('input-interaction-content').value = '';
    $('checkbox-intel-has-date').checked = false;
    $('intel-date-wrapper').classList.add('hidden');
    $('input-intel-date').value = API.getTodayDateStr();
    $('input-intel-content').value = '';

    renderPersonViewMode(person);
    renderPersonRecords(person.personId);
    setPersonViewMode(mode);

    switchView('person');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function collectPersonFormObject() {
    const closeness = getSelectedCloseness();
    const isCoreNetwork = $('input-is-core-network').checked;
    const isUnfamiliar = closeness === '不熟';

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
      closeness,
      isUnfamiliar,
      isCoreNetwork,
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
      communicationStyle: $('input-communication-style').value.trim(),
      nextMeetupReminder: $('input-inline-meetup-reminder').value.trim(),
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

  async function saveCurrentPerson(silentToast, switchToViewAfterSave) {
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
      renderPersonViewMode(saved);
      renderPersonLinkedEdges(saved.personId);
      renderPersonRecords(saved.personId);

      if (switchToViewAfterSave) {
        setPersonViewMode('view');
      } else {
        refreshPersonHeaderStatus();
      }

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

  async function handleSaveInlineMeetupReminder() {
    const val = $('input-inline-meetup-reminder').value.trim();
    if (state.isCreatingNewPerson) {
      const savedPerson = await saveCurrentPerson(true, false);
      if (!savedPerson) return;
    }

    const person = state.persons.find((p) => p.personId === state.editingPersonId);
    if (!person) return;

    const btn = $('btn-save-inline-reminder');
    btn.disabled = true;
    try {
      const updated = API.normalizePerson({
        ...person,
        nextMeetupReminder: val,
        updatedAt: API.getTodayDateStr()
      });
      const res = await API.savePerson(updated);
      const saved = res.person;
      const idx = state.persons.findIndex((p) => p.personId === saved.personId);
      if (idx !== -1) state.persons[idx] = saved;
      persistCache();

      $('person-header-updated-at').textContent = `最後更新：${formatDateOnly(saved.updatedAt)}`;
      syncInlineMeetupReminderUI(saved.nextMeetupReminder);
      showToast(val ? '已儲存下次見面提醒！' : '已清除下次見面提醒！', 'success');
    } catch (err) {
      showToast(err.message || '儲存提醒失敗', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function handleClearMeetupReminder() {
    $('input-inline-meetup-reminder').value = '';
    await handleSaveInlineMeetupReminder();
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
      openPersonDossier(saved.personId, 'edit');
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
      const savedPerson = await saveCurrentPerson(true, false);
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

  /* ==================== 通用對話分析：雙入口與模式 A / B ==================== */

  function releaseLineImages() {
    state.lineAnalyzer.images = [];
    const fileInput = $('line-image-input');
    if (fileInput) fileInput.value = '';
    renderLineImagesPreview();
  }

  function resetLineAnalyzerState(keepTarget) {
    releaseLineImages();
    state.lineAnalyzer.result = null;
    state.lineAnalyzer.selectedProfileSugKeys = [];
    state.lineAnalyzer.profileFieldRows = [];
    if (!keepTarget) {
      state.lineAnalyzer.entryMode = 'quick';
      state.lineAnalyzer.lockedPersonId = null;
      state.lineAnalyzer.modeBSelectedPersonId = '';
    }
    if ($('line-chat-text')) $('line-chat-text').value = '';
    if ($('line-scenario-input')) $('line-scenario-input').value = '';
    if ($('line-manual-ai-output')) $('line-manual-ai-output').value = '';
    if ($('line-analysis-results')) $('line-analysis-results').classList.add('hidden');
  }

  function openLineAnalyzer(opts) {
    const mode = opts && opts.mode === 'person' && opts.personId ? 'person' : 'quick';
    state.lineAnalyzer.entryMode = mode;
    state.lineAnalyzer.lockedPersonId = mode === 'person' ? opts.personId : null;
    state.lineAnalyzer.modeBSelectedPersonId = mode === 'person' ? opts.personId : '';
    state.lineAnalyzer.aiMode = API.getGeminiApiKey() ? 'api' : 'prompt';

    resetLineAnalyzerState(true);
    if ($('mode-b-person-search')) $('mode-b-person-search').value = '';
    switchView('line');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function getActiveTargetIdForLine() {
    if (state.lineAnalyzer.aiMode === 'prompt') {
      return state.lineAnalyzer.modeBSelectedPersonId || '';
    }
    return state.lineAnalyzer.entryMode === 'person' ? state.lineAnalyzer.lockedPersonId || '' : '';
  }

  function getTargetPersonAndRecords(targetIdOverride) {
    const pid = targetIdOverride !== undefined ? targetIdOverride : getActiveTargetIdForLine();
    if (!pid) {
      return { person: null, records: [] };
    }
    const person = state.persons.find((p) => p.personId === pid) || null;
    const records = state.records
      .filter((r) => r.personId === pid)
      .sort((a, b) => (b.dateStr || b.createdAt || '').localeCompare(a.dateStr || a.createdAt || ''));
    return { person, records };
  }

  function renderLineTargetBanner() {
    const banner = $('line-target-banner');
    const activePid = getActiveTargetIdForLine();
    const { person } = getTargetPersonAndRecords(activePid);
    if (person) {
      const isCore = isPersonCore(person);
      banner.className = 'line-target-banner is-locked';
      banner.innerHTML = `
        <span>🔒 目前對象：${escapeHtml(person.name)}${person.nickname ? ` (${escapeHtml(person.nickname)})` : ''}</span>
        <span class="badge-closeness" data-level="${escapeHtml(person.closeness || '一般朋友')}">${escapeHtml(person.closeness || '一般朋友')}</span>
        ${isCore ? '<span class="badge-core-network">⭐ 核心人脈</span>' : ''}
      `;
    } else {
      banner.className = 'line-target-banner hidden';
      banner.innerHTML = '';
    }
  }

  function renderModeBPersonSelect() {
    const sel = $('mode-b-person-select');
    if (!sel) return;
    const q = ($('mode-b-person-search') ? $('mode-b-person-search').value : '').trim().toLowerCase();
    const currentId = state.lineAnalyzer.modeBSelectedPersonId || '';

    const matching = state.persons.filter((p) => {
      if (p.personId === currentId) return true;
      if (!q) return true;
      return `${p.name} ${p.nickname} ${p.company} ${p.region}`.toLowerCase().includes(q);
    });

    const opts = ['<option value="">— 不指定對象（一般分析）—</option>'];
    matching.forEach((p) => {
      const extra = [p.nickname, p.company, p.closeness].filter(Boolean).join(' · ');
      opts.push(
        `<option value="${escapeHtml(p.personId)}">${escapeHtml(p.name)}${extra ? ` (${escapeHtml(extra)})` : ''}</option>`
      );
    });

    sel.innerHTML = opts.join('');
    sel.value = currentId;
  }

  function updateLinePromptPreview() {
    const targetId = state.lineAnalyzer.modeBSelectedPersonId || '';
    const { person, records } = getTargetPersonAndRecords(targetId);
    const prompt = LINE.buildAnalysisPrompt({
      person,
      records,
      chatText: $('line-chat-text').value,
      scenario: $('line-scenario-input').value,
      forApiJson: false,
      todayStr: API.getTodayDateStr()
    });
    $('line-prompt-preview').value = prompt;
  }

  function setLineAiMode(aiMode) {
    state.lineAnalyzer.aiMode = aiMode;
    const isApi = aiMode === 'api';
    const hasKey = Boolean(API.getGeminiApiKey());

    $('btn-line-mode-api').classList.toggle('is-active', isApi);
    $('btn-line-mode-prompt').classList.toggle('is-active', !isApi);

    // 模式 B 完全隱藏截圖上傳與預覽區，改顯示對象選擇區
    $('line-image-upload-section').classList.toggle('hidden', !isApi);
    $('line-mode-b-target-section').classList.toggle('hidden', isApi);

    $('line-action-api').classList.toggle('hidden', !isApi);
    $('line-action-prompt').classList.toggle('hidden', isApi);
    $('line-mode-api-notice').classList.toggle('hidden', !(isApi && !hasKey));

    if (!isApi) {
      renderModeBPersonSelect();
      updateLinePromptPreview();
    }
    renderLineTargetBanner();
    if (state.lineAnalyzer.result) {
      updateLineSaveButtonsVisibility();
    }
  }

  function renderLineAnalyzerView() {
    setLineAiMode(state.lineAnalyzer.aiMode || (API.getGeminiApiKey() ? 'api' : 'prompt'));
    renderLineImagesPreview();
    if (state.lineAnalyzer.result) {
      renderLineAnalysisResults();
    } else {
      $('line-analysis-results').classList.add('hidden');
    }
  }

  function renderLineImagesPreview() {
    const preview = $('line-images-preview');
    const summary = $('line-compression-summary');
    const clearBtn = $('btn-clear-line-images');
    const imgs = state.lineAnalyzer.images || [];

    if (imgs.length === 0) {
      preview.innerHTML = '';
      preview.classList.add('hidden');
      summary.classList.add('hidden');
      clearBtn.classList.add('hidden');
      return;
    }

    const totalOrig = imgs.reduce((s, i) => s + (i.originalBytes || 0), 0);
    const totalComp = imgs.reduce((s, i) => s + (i.compressedBytes || 0), 0);
    const ratio = totalOrig > 0 ? Math.max(0, Math.round((1 - totalComp / totalOrig) * 100)) : 0;

    summary.textContent = `已壓縮 ${imgs.length} 張截圖：${LINE.formatBytes(totalOrig)} → ${LINE.formatBytes(totalComp)}（節省 ${ratio}% 空間，分析後立即釋放）`;
    summary.classList.remove('hidden');
    clearBtn.classList.remove('hidden');
    preview.classList.remove('hidden');

    preview.innerHTML = imgs
      .map(
        (img) => `
          <div class="line-img-thumb">
            <img src="${escapeHtml(img.dataUrl)}" alt="${escapeHtml(img.name)}">
            <button type="button" class="btn-remove-line-img" data-rm-img="${escapeHtml(img.id)}" aria-label="移除圖片">✕</button>
            <div class="line-img-meta">${img.width}×${img.height} · ${LINE.formatBytes(img.compressedBytes)}</div>
          </div>
        `
      )
      .join('');

    preview.querySelectorAll('.btn-remove-line-img').forEach((btn) => {
      btn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        const id = btn.dataset.rmImg;
        state.lineAnalyzer.images = state.lineAnalyzer.images.filter((i) => i.id !== id);
        renderLineImagesPreview();
      });
    });
  }

  async function handleIncomingLineFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type && f.type.startsWith('image/'));
    if (files.length === 0) return;

    try {
      const compressedList = await Promise.all(files.map((f) => LINE.compressImageFile(f)));
      state.lineAnalyzer.images.push(...compressedList);
      renderLineImagesPreview();
      showToast(`已壓縮並載入 ${compressedList.length} 張截圖`, 'success');
    } catch (err) {
      showToast(err.message || '圖片壓縮失敗', 'error');
    }
  }

  async function handleRunGeminiAnalysis() {
    const apiKey = API.getGeminiApiKey();
    if (!apiKey) {
      $('line-mode-api-notice').classList.remove('hidden');
      showToast('請先於設定頁填入 Gemini API Key，或切換為模式 B 複製提示詞', 'warn');
      return;
    }

    const chatText = $('line-chat-text').value.trim();
    const images = state.lineAnalyzer.images || [];
    if (images.length === 0 && !chatText) {
      showToast('請至少上傳一張對話截圖或貼上純文字對話', 'warn');
      return;
    }

    const lockedId =
      state.lineAnalyzer.entryMode === 'person' ? state.lineAnalyzer.lockedPersonId : null;
    const { person, records } = getTargetPersonAndRecords(lockedId);
    const prompt = LINE.buildAnalysisPrompt({
      person,
      records,
      chatText,
      scenario: $('line-scenario-input').value,
      forApiJson: true,
      todayStr: API.getTodayDateStr()
    });

    const btn = $('btn-run-gemini-analysis');
    const loading = $('line-loading-indicator');
    btn.disabled = true;
    loading.classList.remove('hidden');

    try {
      const result = await LINE.analyzeWithGemini({
        apiKey,
        model: API.getGeminiModel(),
        images,
        prompt
      });

      state.lineAnalyzer.result = result;
      state.lineAnalyzer.selectedProfileSugKeys = Object.keys(result.profileSuggestions || {});
      state.lineAnalyzer.profileFieldRows = buildProfileFieldRowsFromSuggestions(
        result.profileSuggestions
      );
      renderLineAnalysisResults();
      showToast('AI 對話分析完成，暫存截圖已自動釋放！', 'success');
    } catch (err) {
      showToast(err.message || 'Gemini 分析失敗', 'error');
    } finally {
      releaseLineImages();
      btn.disabled = false;
      loading.classList.add('hidden');
    }
  }

  async function handleCopyAiPrompt() {
    updateLinePromptPreview();
    const prompt = $('line-prompt-preview').value;
    await copyTextToClipboard(prompt);
    showToast('已複製分析提示詞！可直接貼到 Google AI / Gemini 搭配截圖使用', 'success');
  }

  function handleParseManualAiOutput() {
    const raw = $('line-manual-ai-output').value.trim();
    try {
      const result = LINE.parseManualAiResponse(raw);
      state.lineAnalyzer.result = result;
      state.lineAnalyzer.selectedProfileSugKeys = Object.keys(result.profileSuggestions || {});
      state.lineAnalyzer.profileFieldRows = buildProfileFieldRowsFromSuggestions(
        result.profileSuggestions
      );
      renderLineAnalysisResults();
      showToast('已解析貼回的 AI 分析結果，可勾選並儲存情報！', 'success');
    } catch (err) {
      showToast(err.message || '解析失敗', 'error');
    }
  }

  async function handleQuickAddPersonFromModeB() {
    const name = $('quick-person-name').value.trim();
    if (!name) {
      showToast('請輸入聯絡人姓名', 'warn');
      $('quick-person-name').focus();
      return;
    }

    const closeness = $('quick-person-closeness').value || '一般朋友';
    const isCoreNetwork = $('quick-person-core').checked;
    const isUnfamiliar = closeness === '不熟';

    const newPerson = API.normalizePerson({
      personId: API.generateLocalId('p'),
      name,
      closeness,
      isUnfamiliar,
      isCoreNetwork,
      communicationStyle: $('quick-person-style').value.trim(),
      metOccasion: $('quick-person-note').value.trim(),
      updatedAt: API.getTodayDateStr()
    });

    const btn = $('btn-save-quick-person');
    btn.disabled = true;
    try {
      const res = await API.savePerson(newPerson);
      const saved = res.person;
      state.persons.unshift(saved);
      persistCache();

      state.lineAnalyzer.modeBSelectedPersonId = saved.personId;
      $('mode-b-person-search').value = '';
      renderModeBPersonSelect();
      renderLineTargetBanner();
      updateLinePromptPreview();

      $('quick-person-name').value = '';
      $('quick-person-closeness').value = '一般朋友';
      $('quick-person-core').checked = false;
      $('quick-person-style').value = '';
      $('quick-person-note').value = '';
      closeModal('modal-quick-add-person');

      showToast(`已建立並選取「${saved.name}」`, 'success');
    } catch (err) {
      showToast(err.message || '快速建檔失敗', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function updateLineSaveButtonsVisibility() {
    const activePid = getActiveTargetIdForLine();
    const hasLocked = Boolean(activePid);
    $('btn-line-save-locked').classList.toggle('hidden', !hasLocked);
    $('btn-line-open-classify').classList.toggle('hidden', hasLocked);
  }

  function buildProfileFieldRowsFromSuggestions(profileSuggestions) {
    const sug =
      profileSuggestions && typeof profileSuggestions === 'object' ? profileSuggestions : {};
    return LINE.PROFILE_SUGGESTION_KEYS.filter((k) => String(sug[k] || '').trim()).map((k) => ({
      id: API.generateLocalId('pf'),
      selected: true,
      fieldKey: k,
      value: String(sug[k] || '').trim()
    }));
  }

  function renderLineAnalysisResults() {
    const res = state.lineAnalyzer.result;
    if (!res) return;

    $('line-analysis-results').classList.remove('hidden');
    $('line-result-mood').textContent = res.moodAndSubtext || '（無情緒摘要）';

    const repliesEl = $('line-result-replies');
    if (!res.replies || res.replies.length === 0) {
      repliesEl.innerHTML = '<p class="form-hint">未產生建議回覆卡片。</p>';
    } else {
      repliesEl.innerHTML = res.replies
        .map(
          (rep, idx) => `
            <div class="reply-card">
              <div class="reply-card-head">
                <span class="reply-tone-badge">${escapeHtml(rep.tone || `語氣 ${idx + 1}`)}</span>
                <button type="button" class="btn btn-outline btn-xs btn-copy-reply" data-reply-idx="${idx}">
                  📋 一鍵複製
                </button>
              </div>
              <p class="reply-message-text">${escapeHtml(rep.message)}</p>
              ${rep.reason ? `<p class="reply-reason-text">💡 ${escapeHtml(rep.reason)}</p>` : ''}
            </div>
          `
        )
        .join('');

      repliesEl.querySelectorAll('.btn-copy-reply').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = res.replies[Number(btn.dataset.replyIdx)];
          if (item && item.message) {
            await copyTextToClipboard(item.message);
            showToast(`已複製「${item.tone}」建議回覆`, 'success');
          }
        });
      });
    }

    renderLineDateEventsList();
    renderLineProfileSuggestionsList();
    renderLineExtractedIntelList();
    updateLineSaveButtonsVisibility();
  }

  function renderLineDateEventsList() {
    const wrap = $('line-result-date-events-wrap');
    const listEl = $('line-result-date-events');
    if (!wrap || !listEl) return;

    const res = state.lineAnalyzer.result;
    const events = (res && Array.isArray(res.dateEvents) ? res.dateEvents : []);
    if (events.length === 0) {
      wrap.classList.add('hidden');
      listEl.innerHTML = '';
      return;
    }

    const catLabels = {
      self_birthday: '🎂 對象本人生日',
      other_birthday: '🎁 他人／寵物生日',
      anniversary: '💐 週年紀念',
      event: '📌 一次性事件'
    };

    wrap.classList.remove('hidden');
    listEl.innerHTML = events
      .map((ev, idx) => {
        const badges = [`<span class="date-event-pill">${catLabels[ev.category] || '📅 重要日期'}</span>`];
        if (ev.isLunar) {
          badges.push('<span class="date-event-pill is-warn">🌙 農曆</span>');
        }
        if (ev.dateStatus === 'estimated') {
          badges.push('<span class="date-event-pill is-warn">⚠️ 推估待確認</span>');
        } else if (ev.dateStatus === 'relative_unknown') {
          badges.push('<span class="date-event-pill is-warn">❓ 缺基準日待確認</span>');
        }
        const showYearInput = ev.targetDest === 'birthday';
        return `
          <div class="date-event-extract-row" data-de-idx="${idx}">
            <div class="date-event-controls">
              <div class="date-event-badges">
                <label class="checkbox-inline">
                  <input type="checkbox" class="chk-de-selected" data-idx="${idx}" ${ev.selected ? 'checked' : ''}>
                  <span>歸檔</span>
                </label>
                ${badges.join('')}
              </div>
              <select class="select-control select-sm sel-de-dest" data-idx="${idx}" style="padding:3px 8px;font-size:0.78rem;">
                <option value="birthday" ${ev.targetDest === 'birthday' ? 'selected' : ''}>寫入：對象本人生日</option>
                <option value="custom_date" ${ev.targetDest === 'custom_date' ? 'selected' : ''}>加入：自訂重要日期</option>
                <option value="interaction" ${ev.targetDest === 'interaction' ? 'selected' : ''}>寫入：互動紀錄區</option>
                <option value="intel" ${ev.targetDest === 'intel' ? 'selected' : ''}>寫入：其他情報區</option>
              </select>
            </div>
            <div class="date-event-inputs-row ${showYearInput ? 'has-year' : ''}">
              <input type="text" class="form-control inp-de-date" data-idx="${idx}" value="${escapeHtml(ev.date)}" placeholder="MM-DD 或 YYYY-MM-DD">
              ${
                showYearInput
                  ? `<input type="text" class="form-control inp-de-year" data-idx="${idx}" value="${escapeHtml(ev.yearIfKnown)}" placeholder="出生年(選填)">`
                  : ''
              }
              <input type="text" class="form-control inp-de-label" data-idx="${idx}" value="${escapeHtml(ev.label)}" placeholder="事件名稱（例如：老婆生日（小美））">
            </div>
            ${ev.rawQuote ? `<div class="date-event-quote">💬 原文：「${escapeHtml(ev.rawQuote)}」</div>` : ''}
            <label class="checkbox-inline" style="font-size:0.78rem;">
              <input type="checkbox" class="chk-de-meetup" data-idx="${idx}" ${ev.addToNextMeetup ? 'checked' : ''}>
              <span>📌 同時加入「下次見面必聊提醒」</span>
            </label>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.chk-de-selected').forEach((chk) => {
      chk.addEventListener('change', () => {
        events[Number(chk.dataset.idx)].selected = chk.checked;
      });
    });

    listEl.querySelectorAll('.sel-de-dest').forEach((sel) => {
      sel.addEventListener('change', () => {
        events[Number(sel.dataset.idx)].targetDest = sel.value;
        renderLineDateEventsList();
      });
    });

    listEl.querySelectorAll('.inp-de-date').forEach((inp) => {
      inp.addEventListener('input', () => {
        events[Number(inp.dataset.idx)].date = inp.value;
      });
    });

    listEl.querySelectorAll('.inp-de-year').forEach((inp) => {
      inp.addEventListener('input', () => {
        events[Number(inp.dataset.idx)].yearIfKnown = inp.value;
      });
    });

    listEl.querySelectorAll('.inp-de-label').forEach((inp) => {
      inp.addEventListener('input', () => {
        events[Number(inp.dataset.idx)].label = inp.value;
      });
    });

    listEl.querySelectorAll('.chk-de-meetup').forEach((chk) => {
      chk.addEventListener('change', () => {
        events[Number(chk.dataset.idx)].addToNextMeetup = chk.checked;
      });
    });
  }

  function renderLineProfileSuggestionsList() {
    const sugList = $('line-result-profile-suggestions');
    if (!sugList) return;
    const rows = state.lineAnalyzer.profileFieldRows || [];
    const activePid = getActiveTargetIdForLine();
    const { person } = getTargetPersonAndRecords(activePid);

    if (rows.length === 0) {
      sugList.innerHTML =
        '<p class="form-hint">本次對話未偵測到明確的新檔案欄位，可點上方「＋ 新增欄位」手動指定，或將下方情報改派至指定欄位。</p>';
      return;
    }

    sugList.innerHTML = rows
      .map((row, idx) => {
        const fieldOptions = LINE.PROFILE_SUGGESTION_KEYS.map((key) => {
          const label = LINE.PROFILE_FIELD_LABELS[key] || key;
          return `<option value="${escapeHtml(key)}" ${row.fieldKey === key ? 'selected' : ''}>${escapeHtml(label)}</option>`;
        }).join('');

        let currentHint = '';
        if (person) {
          const curVal = String(person[row.fieldKey] || '').trim();
          if (curVal) {
            const preview = curVal.length > 60 ? `${curVal.slice(0, 60)}…` : curVal;
            currentHint = `<div class="profile-sug-current-hint">現有內容：${escapeHtml(preview)}（儲存時將自動附加）</div>`;
          } else {
            currentHint = '<div class="profile-sug-current-hint">原欄位空白，儲存時將直接填入</div>';
          }
        }

        return `
          <div class="profile-sug-row" data-pf-idx="${idx}">
            <div class="profile-sug-controls">
              <label class="checkbox-inline">
                <input type="checkbox" class="chk-profile-sug-row" data-idx="${idx}" ${row.selected ? 'checked' : ''}>
                <span>儲存</span>
              </label>
              <div class="btn-row">
                <select class="select-control select-sm sel-profile-sug-field" data-idx="${idx}" aria-label="指定寫入欄位" style="padding:3px 8px;font-size:0.78rem;">
                  <optgroup label="直接寫入人物欄位">${fieldOptions}</optgroup>
                  <optgroup label="改存為紀錄">
                    <option value="record:interaction">改存：互動紀錄區</option>
                    <option value="record:intel">改存：其他情報區</option>
                  </optgroup>
                </select>
                <button type="button" class="btn btn-ghost btn-xs btn-remove-profile-sug" data-idx="${idx}" title="移除此欄建議" aria-label="移除">✕</button>
              </div>
            </div>
            <textarea class="form-control txt-profile-sug-value" data-idx="${idx}" rows="2" placeholder="輸入要寫入此欄位的內容...">${escapeHtml(row.value)}</textarea>
            ${currentHint}
          </div>
        `;
      })
      .join('');

    sugList.querySelectorAll('.chk-profile-sug-row').forEach((chk) => {
      chk.addEventListener('change', () => {
        rows[Number(chk.dataset.idx)].selected = chk.checked;
      });
    });

    sugList.querySelectorAll('.txt-profile-sug-value').forEach((ta) => {
      ta.addEventListener('input', () => {
        rows[Number(ta.dataset.idx)].value = ta.value;
      });
    });

    sugList.querySelectorAll('.btn-remove-profile-sug').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        rows.splice(idx, 1);
        renderLineProfileSuggestionsList();
      });
    });

    sugList.querySelectorAll('.sel-profile-sug-field').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.idx);
        const val = sel.value;
        const row = rows[idx];
        if (!row) return;

        if (val === 'record:interaction' || val === 'record:intel') {
          const isInter = val === 'record:interaction';
          if (!state.lineAnalyzer.result) {
            state.lineAnalyzer.result = {
              moodAndSubtext: '',
              replies: [],
              extractedIntel: [],
              profileSuggestions: {}
            };
          }
          if (!Array.isArray(state.lineAnalyzer.result.extractedIntel)) {
            state.lineAnalyzer.result.extractedIntel = [];
          }
          state.lineAnalyzer.result.extractedIntel.push({
            id: API.generateLocalId('intel'),
            selected: row.selected,
            recordType: isInter ? 'interaction' : 'intel',
            hasDate: isInter,
            dateStr: isInter ? API.getTodayDateStr() : '',
            content: String(row.value || '').trim()
          });
          rows.splice(idx, 1);
          renderLineProfileSuggestionsList();
          renderLineExtractedIntelList();
          showToast(isInter ? '已改存至「互動紀錄區」' : '已改存至「其他情報區」', 'info');
        } else {
          row.fieldKey = val;
          renderLineProfileSuggestionsList();
        }
      });
    });
  }

  function renderLineExtractedIntelList() {
    const res = state.lineAnalyzer.result;
    const listEl = $('line-result-intel-list');
    if (!res || !res.extractedIntel || res.extractedIntel.length === 0) {
      listEl.innerHTML =
        '<p class="form-hint">所有新資訊皆已自動歸位至上方人物欄位（或暫無需記入紀錄區的項目），需要時可點「＋ 手動補充一條」。</p>';
      return;
    }

    const fieldMoveOptions = LINE.PROFILE_SUGGESTION_KEYS.map(
      (key) => `<option value="field:${escapeHtml(key)}">欄位：${escapeHtml(LINE.PROFILE_FIELD_LABELS[key] || key)}</option>`
    ).join('');

    listEl.innerHTML = res.extractedIntel
      .map(
        (item, idx) => `
          <div class="intel-extract-row" data-intel-idx="${idx}">
            <div class="intel-extract-controls">
              <label class="checkbox-inline">
                <input type="checkbox" class="chk-intel-selected" data-idx="${idx}" ${item.selected ? 'checked' : ''}>
                <span>儲存這條</span>
              </label>
              <div class="btn-row">
                <select class="select-control select-sm sel-intel-type" data-idx="${idx}" style="padding:3px 8px;font-size:0.78rem;">
                  <optgroup label="寫入紀錄區">
                    <option value="intel" ${item.recordType === 'intel' ? 'selected' : ''}>寫入：其他情報區</option>
                    <option value="interaction" ${item.recordType === 'interaction' ? 'selected' : ''}>寫入：互動紀錄區</option>
                  </optgroup>
                  <optgroup label="改為直接寫入人物欄位">${fieldMoveOptions}</optgroup>
                </select>
                <label class="checkbox-inline" style="font-size:0.78rem;">
                  <input type="checkbox" class="chk-intel-has-date" data-idx="${idx}" ${item.hasDate ? 'checked' : ''}>
                  <span>日期</span>
                </label>
                <input type="date" class="form-control inp-intel-date ${item.hasDate ? '' : 'hidden'}" data-idx="${idx}" value="${escapeHtml(item.dateStr || API.getTodayDateStr())}" style="width:132px;padding:3px 6px;font-size:0.78rem;">
              </div>
            </div>
            <textarea class="form-control txt-intel-content" data-idx="${idx}" rows="2">${escapeHtml(item.content)}</textarea>
          </div>
        `
      )
      .join('');

    listEl.querySelectorAll('.chk-intel-selected').forEach((chk) => {
      chk.addEventListener('change', () => {
        res.extractedIntel[Number(chk.dataset.idx)].selected = chk.checked;
      });
    });

    listEl.querySelectorAll('.sel-intel-type').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.idx);
        const val = sel.value;
        if (val.startsWith('field:')) {
          const fieldKey = val.slice(6);
          const item = res.extractedIntel[idx];
          if (!item) return;
          const text = String(item.content || '').trim();
          const rows = state.lineAnalyzer.profileFieldRows || [];
          const existing = rows.find((r) => r.fieldKey === fieldKey);
          if (existing) {
            const cur = String(existing.value || '').trim();
            if (text && !cur.includes(text)) {
              existing.value = cur ? `${cur}\n${text}` : text;
            }
            existing.selected = true;
          } else {
            rows.push({
              id: API.generateLocalId('pf'),
              selected: true,
              fieldKey,
              value: text
            });
            state.lineAnalyzer.profileFieldRows = rows;
          }
          res.extractedIntel.splice(idx, 1);
          renderLineProfileSuggestionsList();
          renderLineExtractedIntelList();
          showToast(`已歸位至「${LINE.PROFILE_FIELD_LABELS[fieldKey] || fieldKey}」欄位！`, 'success');
        } else {
          res.extractedIntel[idx].recordType = val;
        }
      });
    });

    listEl.querySelectorAll('.chk-intel-has-date').forEach((chk) => {
      chk.addEventListener('change', () => {
        const idx = Number(chk.dataset.idx);
        const item = res.extractedIntel[idx];
        item.hasDate = chk.checked;
        if (chk.checked && !item.dateStr) {
          item.dateStr = API.getTodayDateStr();
        }
        renderLineExtractedIntelList();
      });
    });

    listEl.querySelectorAll('.inp-intel-date').forEach((inp) => {
      inp.addEventListener('change', () => {
        res.extractedIntel[Number(inp.dataset.idx)].dateStr = inp.value;
      });
    });

    listEl.querySelectorAll('.txt-intel-content').forEach((ta) => {
      ta.addEventListener('input', () => {
        res.extractedIntel[Number(ta.dataset.idx)].content = ta.value;
      });
    });
  }

  function gatherSelectedLineUpdates() {
    const res = state.lineAnalyzer.result || { extractedIntel: [], profileSuggestions: {} };
    const selectedRecords = (res.extractedIntel || [])
      .filter((i) => i.selected && String(i.content || '').trim())
      .map((i) => ({
        recordType: i.recordType === 'interaction' ? 'interaction' : 'intel',
        hasDate: Boolean(i.hasDate),
        dateStr: i.hasDate ? i.dateStr || API.getTodayDateStr() : '',
        content: String(i.content || '').trim()
      }));

    const profileUpdates = {};
    (state.lineAnalyzer.profileFieldRows || []).forEach((row) => {
      if (!row || !row.selected || !row.fieldKey) return;
      const val = String(row.value || '').trim();
      if (!val) return;
      const cur = String(profileUpdates[row.fieldKey] || '').trim();
      if (!cur) {
        profileUpdates[row.fieldKey] = val;
      } else if (!cur.includes(val)) {
        profileUpdates[row.fieldKey] = `${cur}\n${val}`;
      }
    });

    // 處理 dateEvents 勾選歸檔
    let birthdayUpdate = null;
    const customDatesToAdd = [];
    (res.dateEvents || []).forEach((ev) => {
      if (!ev || !ev.selected) return;
      const dateStr = String(ev.date || '').trim();
      const label = String(ev.label || '').trim() || '重要日期';
      const rawQuote = String(ev.rawQuote || '').trim();
      const isFullDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
      const isMdDate = /^\d{2}-\d{2}$/.test(dateStr);

      if (ev.addToNextMeetup) {
        const reminderLine = dateStr ? `[${dateStr}] ${label}` : label;
        const curRem = String(profileUpdates.nextMeetupReminder || '').trim();
        if (!curRem) {
          profileUpdates.nextMeetupReminder = reminderLine;
        } else if (!curRem.includes(reminderLine)) {
          profileUpdates.nextMeetupReminder = `${curRem}\n${reminderLine}`;
        }
      }

      if (ev.targetDest === 'birthday') {
        const nextBday = {};
        const yearStr = String(ev.yearIfKnown || '').trim();
        if (/^\d{4}$/.test(yearStr)) {
          nextBday.bdayYear = yearStr;
        }
        if (isFullDate) {
          const [y, m, d] = dateStr.split('-');
          if (!nextBday.bdayYear) nextBday.bdayYear = y;
          nextBday.bdayMonth = m;
          nextBday.bdayDay = d;
        } else if (isMdDate) {
          const [m, d] = dateStr.split('-');
          nextBday.bdayMonth = m;
          nextBday.bdayDay = d;
        }
        if (nextBday.bdayYear || nextBday.bdayMonth || nextBday.bdayDay) {
          birthdayUpdate = nextBday;
        }
      } else if (ev.targetDest === 'custom_date') {
        const finalLabel = ev.isLunar && !label.includes('農曆') ? `${label}（農曆）` : label;
        customDatesToAdd.push({
          hasYear: isFullDate,
          dateStr,
          label: finalLabel
        });
      } else {
        const rType = ev.targetDest === 'interaction' ? 'interaction' : 'intel';
        const parts = [label];
        if (dateStr && !isFullDate) parts.push(`（${dateStr}）`);
        if (ev.isLunar && !label.includes('農曆')) parts.push('（農曆）');
        if (ev.dateStatus === 'estimated') parts.push('（推估待確認）');
        if (ev.dateStatus === 'relative_unknown') parts.push('（缺基準日待確認）');
        if (rawQuote) parts.push(`｜原文：${rawQuote}`);
        selectedRecords.push({
          recordType: rType,
          hasDate: isFullDate,
          dateStr: isFullDate ? dateStr : '',
          content: parts.join('')
        });
      }
    });

    return { selectedRecords, profileUpdates, birthdayUpdate, customDatesToAdd };
  }

  async function applyDateAndProfileUpdatesViaSavePerson(
    person,
    profileUpdates,
    birthdayUpdate,
    customDatesToAdd
  ) {
    const merged = { ...person };
    Object.keys(profileUpdates || {}).forEach((field) => {
      const incoming = String(profileUpdates[field] || '').trim();
      if (!incoming) return;
      const current = String(merged[field] || '').trim();
      if (!current) {
        merged[field] = incoming;
      } else if (!current.includes(incoming)) {
        merged[field] = `${current}\n${incoming}`;
      }
    });

    if (birthdayUpdate) {
      if (birthdayUpdate.bdayYear) merged.bdayYear = birthdayUpdate.bdayYear;
      if (birthdayUpdate.bdayMonth) merged.bdayMonth = birthdayUpdate.bdayMonth;
      if (birthdayUpdate.bdayDay) merged.bdayDay = birthdayUpdate.bdayDay;
    }

    let addedDatesCount = 0;
    if (Array.isArray(customDatesToAdd) && customDatesToAdd.length > 0) {
      let existingDates = [];
      try {
        const parsed = JSON.parse(merged.customDatesJson || '[]');
        if (Array.isArray(parsed)) existingDates = parsed;
      } catch (e) {
        existingDates = [];
      }
      const seen = new Set(
        existingDates.map(
          (d) =>
            `${String((d && d.dateStr) || '').trim().toLowerCase()}|${String(
              (d && d.label) || ''
            )
              .trim()
              .toLowerCase()}`
        )
      );
      customDatesToAdd.forEach((d) => {
        const k = `${String(d.dateStr || '').trim().toLowerCase()}|${String(d.label || '')
          .trim()
          .toLowerCase()}`;
        if (seen.has(k)) return;
        seen.add(k);
        existingDates.push({
          id: API.generateLocalId('cd'),
          hasYear: Boolean(d.hasYear),
          dateStr: d.dateStr,
          label: d.label
        });
        addedDatesCount++;
      });
      merged.customDatesJson = JSON.stringify(existingDates);
    }

    merged.updatedAt = API.getTodayDateStr();
    const res = await API.savePerson(merged);
    return { savedPerson: res.person, synced: res.synced, addedDatesCount };
  }

  function applyLineSyncToLocalState(personId, syncRes, fallbackProfileUpdates) {
    if (Array.isArray(syncRes.addedRecords) && syncRes.addedRecords.length > 0) {
      syncRes.addedRecords.forEach((rec) => {
        if (!state.records.some((r) => r.recordId === rec.recordId)) {
          state.records.unshift(rec);
        }
      });
    }

    const pIdx = state.persons.findIndex((p) => p.personId === personId);
    if (pIdx !== -1) {
      if (Array.isArray(syncRes.updatedPersons) && syncRes.updatedPersons.length > 0) {
        const cloudPerson = syncRes.updatedPersons.find((p) => p.personId === personId);
        if (cloudPerson) {
          state.persons[pIdx] = cloudPerson;
        }
      } else {
        const target = { ...state.persons[pIdx] };
        Object.keys(fallbackProfileUpdates || {}).forEach((field) => {
          const incoming = String(fallbackProfileUpdates[field] || '').trim();
          if (!incoming) return;
          const current = String(target[field] || '').trim();
          if (!current) {
            target[field] = incoming;
          } else if (!current.includes(incoming)) {
            target[field] = `${current}\n${incoming}`;
          }
        });
        target.updatedAt = syncRes.syncedAt || API.getTodayDateStr();
        state.persons[pIdx] = API.normalizePerson(target);
      }
    }

    persistCache();
  }

  async function handleSaveLineToLockedPerson() {
    const personId = getActiveTargetIdForLine();
    if (!personId) return;

    const { selectedRecords, profileUpdates, birthdayUpdate, customDatesToAdd } =
      gatherSelectedLineUpdates();
    const hasDateUpdates = Boolean(birthdayUpdate) || customDatesToAdd.length > 0;
    if (
      selectedRecords.length === 0 &&
      Object.keys(profileUpdates).length === 0 &&
      !hasDateUpdates
    ) {
      showToast('請至少勾選一筆日期事件、新情報或檔案更新欄位', 'warn');
      return;
    }

    const btn = $('btn-line-save-locked');
    btn.disabled = true;
    try {
      let synced = false;
      let addedDatesCount = 0;
      let recCount = 0;
      const fieldCount = Object.keys(profileUpdates).length;

      if (hasDateUpdates) {
        const curPerson = state.persons.find((p) => p.personId === personId);
        if (!curPerson) throw new Error('找不到目前人物檔案');
        const saveRes = await applyDateAndProfileUpdatesViaSavePerson(
          curPerson,
          profileUpdates,
          birthdayUpdate,
          customDatesToAdd
        );
        const pIdx = state.persons.findIndex((p) => p.personId === personId);
        if (pIdx !== -1) state.persons[pIdx] = saveRes.savedPerson;
        synced = saveRes.synced;
        addedDatesCount = saveRes.addedDatesCount;

        if (selectedRecords.length > 0) {
          const syncRes = await API.syncFromLineAnalyzer({
            personId,
            mergeMode: 'append',
            records: selectedRecords,
            profileUpdates: {}
          });
          applyLineSyncToLocalState(personId, syncRes, {});
          synced = synced || syncRes.synced;
          recCount = syncRes.addedRecords.length;
        } else {
          persistCache();
        }
      } else {
        const syncRes = await API.syncFromLineAnalyzer({
          personId,
          mergeMode: 'append',
          records: selectedRecords,
          profileUpdates
        });
        applyLineSyncToLocalState(personId, syncRes, profileUpdates);
        synced = syncRes.synced;
        recCount = syncRes.addedRecords.length;
      }

      const summaryParts = [];
      if (birthdayUpdate) summaryParts.push('更新生日');
      if (addedDatesCount > 0) summaryParts.push(`新增 ${addedDatesCount} 個重要日期`);
      if (fieldCount > 0) summaryParts.push(`更新 ${fieldCount} 個檔案欄位`);
      if (recCount > 0) summaryParts.push(`新增 ${recCount} 筆紀錄`);
      const summaryText = summaryParts.join('、') || '更新檔案';
      showToast(synced ? `已${summaryText}並同步雲端！` : `已${summaryText}至本地檔案！`, 'success');
      openPersonDossier(personId, 'view');
    } catch (err) {
      showToast(err.message || '儲存情報失敗', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function openLineClassifyModal() {
    const { selectedRecords, profileUpdates, birthdayUpdate, customDatesToAdd } =
      gatherSelectedLineUpdates();
    const sug = profileUpdates || {};

    if (
      selectedRecords.length === 0 &&
      Object.keys(sug).length === 0 &&
      !birthdayUpdate &&
      customDatesToAdd.length === 0
    ) {
      showToast('請至少勾選一筆日期事件、人物欄位更新或補充紀錄', 'warn');
      return;
    }

    state.lineAnalyzer.classifySelectedPersonId = null;
    $('classify-person-search').value = '';
    setClassifyTab(state.persons.length > 0 ? 'existing' : 'new');
    renderClassifyPersonList('');

    $('classify-new-name').value = '';
    $('classify-new-closeness').value = '一般朋友';
    $('classify-new-core').checked = false;
    $('classify-new-nickname').value = sug.nickname || '';
    $('classify-new-company').value = sug.company || '';
    $('classify-new-job-title').value = sug.jobTitle || '';
    $('classify-new-region').value = sug.region || '';
    $('classify-new-appearance').value = sug.appearancePersonality || '';
    $('classify-new-style').value = sug.communicationStyle || '';
    $('classify-new-reminder').value = sug.nextMeetupReminder || '';
    $('classify-new-food').value = sug.foodLikesDislikes || '';
    $('classify-new-interests').value = sug.interests || '';
    $('classify-new-favorites').value = sug.favoriteThingsAndGifts || '';
    $('classify-new-taboos').value = sug.socialTaboos || '';
    $('classify-new-family').value = sug.familyRelations || '';
    $('classify-new-goals').value = sug.recentGoalsAndWorries || '';

    openModal('modal-line-classify');
  }

  function setClassifyTab(tab) {
    state.lineAnalyzer.classifyTab = tab;
    $('tab-classify-existing').classList.toggle('is-active', tab === 'existing');
    $('tab-classify-new').classList.toggle('is-active', tab === 'new');
    $('panel-classify-existing').classList.toggle('hidden', tab !== 'existing');
    $('panel-classify-new').classList.toggle('hidden', tab !== 'new');
  }

  function renderClassifyPersonList(query) {
    const listEl = $('classify-person-list');
    const q = String(query || '').trim().toLowerCase();
    const matches = state.persons.filter((p) => {
      if (!q) return true;
      return `${p.name} ${p.nickname} ${p.company} ${p.region}`.toLowerCase().includes(q);
    });

    if (matches.length === 0) {
      listEl.innerHTML = '<div style="padding:14px;text-align:center;" class="form-hint">沒有符合的現有聯絡人，可切換「選項 B」直接建立新聯絡人。</div>';
      return;
    }

    listEl.innerHTML = matches
      .map((p) => {
        const selected = state.lineAnalyzer.classifySelectedPersonId === p.personId;
        const meta = [p.company, p.region].filter(Boolean).join(' · ');
        return `
          <button type="button" class="classify-person-item ${selected ? 'is-selected' : ''}" data-pick-pid="${escapeHtml(p.personId)}">
            <div>
              <strong>${escapeHtml(p.name)}</strong>
              ${p.nickname ? `<span class="form-hint"> (${escapeHtml(p.nickname)})</span>` : ''}
              ${meta ? `<div class="form-hint">${escapeHtml(meta)}</div>` : ''}
            </div>
            <span class="badge-closeness" data-level="${escapeHtml(p.closeness || '一般朋友')}">${escapeHtml(p.closeness || '一般朋友')}</span>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('.classify-person-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lineAnalyzer.classifySelectedPersonId = btn.dataset.pickPid;
        renderClassifyPersonList($('classify-person-search').value);
      });
    });
  }

  async function handleConfirmClassifyExisting() {
    const personId = state.lineAnalyzer.classifySelectedPersonId;
    if (!personId) {
      showToast('請先點選一位現有聯絡人', 'warn');
      return;
    }

    const { selectedRecords, profileUpdates, birthdayUpdate, customDatesToAdd } =
      gatherSelectedLineUpdates();
    const mergeProfile = $('checkbox-classify-merge-profile').checked;
    const finalUpdates = mergeProfile ? profileUpdates : {};
    const hasDateUpdates = Boolean(birthdayUpdate) || customDatesToAdd.length > 0;

    const btn = $('btn-confirm-classify-existing');
    btn.disabled = true;
    try {
      let addedDatesCount = 0;
      let recCount = 0;
      if (hasDateUpdates) {
        const curPerson = state.persons.find((p) => p.personId === personId);
        if (!curPerson) throw new Error('找不到選擇的聯絡人');
        const saveRes = await applyDateAndProfileUpdatesViaSavePerson(
          curPerson,
          finalUpdates,
          birthdayUpdate,
          customDatesToAdd
        );
        const pIdx = state.persons.findIndex((p) => p.personId === personId);
        if (pIdx !== -1) state.persons[pIdx] = saveRes.savedPerson;
        addedDatesCount = saveRes.addedDatesCount;
        if (selectedRecords.length > 0) {
          const syncRes = await API.syncFromLineAnalyzer({
            personId,
            mergeMode: 'append',
            records: selectedRecords,
            profileUpdates: {}
          });
          applyLineSyncToLocalState(personId, syncRes, {});
          recCount = syncRes.addedRecords.length;
        } else {
          persistCache();
        }
      } else {
        const syncRes = await API.syncFromLineAnalyzer({
          personId,
          mergeMode: 'append',
          records: selectedRecords,
          profileUpdates: finalUpdates
        });
        applyLineSyncToLocalState(personId, syncRes, finalUpdates);
        recCount = syncRes.addedRecords.length;
      }

      closeModal('modal-line-classify');
      const fieldCount = Object.keys(finalUpdates).length;
      const parts = [];
      if (birthdayUpdate) parts.push('更新生日');
      if (addedDatesCount > 0) parts.push(`新增 ${addedDatesCount} 個重要日期`);
      if (fieldCount > 0) parts.push(`寫入 ${fieldCount} 個檔案欄位`);
      if (recCount > 0) parts.push(`新增 ${recCount} 筆紀錄`);
      showToast(`已成功歸類並${parts.join('、') || '更新聯絡人檔案'}！`, 'success');
      openPersonDossier(personId, 'view');
    } catch (err) {
      showToast(err.message || '歸類失敗', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function handleConfirmClassifyNew() {
    const name = $('classify-new-name').value.trim();
    if (!name) {
      showToast('請輸入新聯絡人姓名', 'warn');
      $('classify-new-name').focus();
      return;
    }

    const closeness = $('classify-new-closeness').value || '一般朋友';
    const isCoreNetwork = $('classify-new-core').checked;
    const isUnfamiliar = closeness === '不熟';
    const newPersonId = API.generateLocalId('p');
    const { selectedRecords, birthdayUpdate, customDatesToAdd } = gatherSelectedLineUpdates();

    const newCustomDates = (customDatesToAdd || []).map((d) => ({
      id: API.generateLocalId('cd'),
      hasYear: Boolean(d.hasYear),
      dateStr: d.dateStr,
      label: d.label
    }));

    const newPersonObj = API.normalizePerson({
      personId: newPersonId,
      name,
      nickname: $('classify-new-nickname').value.trim(),
      closeness,
      isUnfamiliar,
      isCoreNetwork,
      company: $('classify-new-company').value.trim(),
      jobTitle: $('classify-new-job-title').value.trim(),
      region: $('classify-new-region').value.trim(),
      bdayYear: (birthdayUpdate && birthdayUpdate.bdayYear) || '',
      bdayMonth: (birthdayUpdate && birthdayUpdate.bdayMonth) || '',
      bdayDay: (birthdayUpdate && birthdayUpdate.bdayDay) || '',
      customDatesJson: JSON.stringify(newCustomDates),
      appearancePersonality: $('classify-new-appearance').value.trim(),
      communicationStyle: $('classify-new-style').value.trim(),
      nextMeetupReminder: $('classify-new-reminder').value.trim(),
      foodLikesDislikes: $('classify-new-food').value.trim(),
      interests: $('classify-new-interests').value.trim(),
      favoriteThingsAndGifts: $('classify-new-favorites').value.trim(),
      socialTaboos: $('classify-new-taboos').value.trim(),
      familyRelations: $('classify-new-family').value.trim(),
      recentGoalsAndWorries: $('classify-new-goals').value.trim(),
      updatedAt: API.getTodayDateStr()
    });

    const btn = $('btn-confirm-classify-new');
    btn.disabled = true;

    try {
      const personRes = await API.savePerson(newPersonObj);
      const savedPerson = personRes.person;
      state.persons.unshift(savedPerson);

      if (selectedRecords.length > 0) {
        const syncRes = await API.syncFromLineAnalyzer({
          personId: savedPerson.personId,
          mergeMode: 'append',
          records: selectedRecords,
          profileUpdates: {}
        });
        applyLineSyncToLocalState(savedPerson.personId, syncRes, {});
      } else {
        persistCache();
      }

      closeModal('modal-line-classify');
      showToast(`已建立新人物「${savedPerson.name}」並寫入預填檔案與情報！`, 'success');
      openPersonDossier(savedPerson.personId, 'view');
    } catch (err) {
      showToast(err.message || '建立新人物失敗', 'error');
    } finally {
      btn.disabled = false;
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

    canvas.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches[0]) startDrag(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
    canvas.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches[0]) moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );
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

  function countIsolatedPersons() {
    const validIds = new Set(state.persons.map((p) => p.personId));
    const connected = new Set();
    state.edges.forEach((e) => {
      if (
        e &&
        validIds.has(e.sourcePersonId) &&
        validIds.has(e.targetPersonId) &&
        e.sourcePersonId !== e.targetPersonId
      ) {
        connected.add(e.sourcePersonId);
        connected.add(e.targetPersonId);
      }
    });
    return state.persons.filter((p) => !connected.has(p.personId)).length;
  }

  function syncGraphFloatingControlsUI() {
    const toggleBtn = $('btn-graph-toggle-isolated');
    if (!toggleBtn) return;
    const isHidden = Boolean(state.hideIsolatedNodes);
    const isolatedCount = countIsolatedPersons();
    toggleBtn.classList.toggle('is-active', isHidden);
    toggleBtn.setAttribute('aria-pressed', String(isHidden));
    toggleBtn.textContent = isHidden
      ? `👁️ 已隱藏無連線 (${isolatedCount})`
      : '👁️ 隱藏無連線人物';
  }

  function enterGraphConnectMode() {
    if (state.persons.length < 2) {
      showToast('至少需要 2 位人物才能建立關係連線', 'warn');
      return;
    }

    const isolatedCount = countIsolatedPersons();
    const visibleCount = state.hideIsolatedNodes
      ? state.persons.length - isolatedCount
      : state.persons.length;

    if (state.hideIsolatedNodes && visibleCount < 2) {
      state.hideIsolatedNodes = false;
      renderGraphView(false);
      showToast('已暫時顯示所有人物以方便點選連線對象', 'info');
    }

    hideGraphNodeCard();
    state.graphConnectMode = { active: true, sourcePersonId: null };

    const addBtn = $('btn-open-add-edge');
    if (addBtn) {
      addBtn.classList.add('is-connect-active');
      addBtn.textContent = '✕ 結束連線';
    }
    const banner = $('graph-connect-banner');
    const bannerText = $('graph-connect-banner-text');
    if (banner && bannerText) {
      bannerText.textContent = '🔗 快捷連線模式：請點選「人物 A」';
      banner.classList.remove('hidden');
    }
  }

  function exitGraphConnectMode(silent) {
    const wasActive = state.graphConnectMode && state.graphConnectMode.active;
    state.graphConnectMode = { active: false, sourcePersonId: null };
    if (typeof GRAPH.setConnectSource === 'function') {
      GRAPH.setConnectSource(null);
    }

    const addBtn = $('btn-open-add-edge');
    if (addBtn) {
      addBtn.classList.remove('is-connect-active');
      addBtn.textContent = '＋ 新增連線';
    }
    const banner = $('graph-connect-banner');
    if (banner) {
      banner.classList.add('hidden');
    }

    if (wasActive && !silent) {
      showToast('已結束快捷連線模式', 'info');
    }
  }

  function handleGraphConnectNodeTap(personId) {
    const person = state.persons.find((p) => p.personId === personId);
    if (!person) return;

    if (!state.graphConnectMode.sourcePersonId) {
      state.graphConnectMode.sourcePersonId = personId;
      GRAPH.setConnectSource(personId);
      const bannerText = $('graph-connect-banner-text');
      if (bannerText) {
        bannerText.textContent = `🔗 已選「${person.name}」，請再點選「人物 B」建立關係…`;
      }
      return;
    }

    if (state.graphConnectMode.sourcePersonId === personId) {
      showToast('請點選另一位不同的人物作為「人物 B」', 'warn');
      return;
    }

    const sourcePersonId = state.graphConnectMode.sourcePersonId;
    exitGraphConnectMode(true);
    openEdgeModal({ sourcePersonId, targetPersonId: personId });
  }

  function renderGraphView(forceLayout) {
    refreshGraphClusterDropdown();
    syncGraphFloatingControlsUI();
    GRAPH.render({
      persons: state.persons,
      edges: state.edges,
      records: state.records,
      clusterMode: state.clusterMode,
      customClusters: state.customClusters,
      savedPositions: state.graphPositions,
      forceLayout,
      hideIsolated: state.hideIsolatedNodes,
      callbacks: {
        onNodeTap: (personId) => {
          if (state.graphConnectMode && state.graphConnectMode.active) {
            handleGraphConnectNodeTap(personId);
          } else {
            showGraphNodeCard(personId);
          }
        },
        onEdgeTap: (edgeId) => {
          if (state.graphConnectMode && state.graphConnectMode.active) {
            exitGraphConnectMode(true);
          }
          openEdgeModal({ edgeId });
        },
        onBackgroundTap: () => {
          if (state.graphConnectMode && state.graphConnectMode.active) {
            exitGraphConnectMode(false);
          } else {
            hideGraphNodeCard();
          }
          $('graph-hint-popover').classList.add('hidden');
          $('btn-graph-hint-toggle').setAttribute('aria-expanded', 'false');
        },
        onPositionsChange: (posMap) => {
          state.graphPositions = { ...state.graphPositions, ...posMap };
          API.saveGraphPositions(state.graphPositions);
        }
      }
    });

    if (state.graphConnectMode && state.graphConnectMode.active && state.graphConnectMode.sourcePersonId) {
      GRAPH.setConnectSource(state.graphConnectMode.sourcePersonId);
    } else if (state.selectedGraphPersonId) {
      if (GRAPH.hasVisibleNode(state.selectedGraphPersonId)) {
        GRAPH.focusPerson(state.selectedGraphPersonId);
      } else {
        hideGraphNodeCard();
      }
    }

    requestAnimationFrame(() => GRAPH.resize());
  }

  function showGraphNodeCard(personId) {
    const person = state.persons.find((p) => p.personId === personId);
    if (!person) return;
    state.selectedGraphPersonId = personId;
    GRAPH.focusPerson(personId);

    const isBestFriend = isPersonBestFriend(person);
    const isCore = isPersonCore(person);
    const avatarEl = $('graph-node-avatar');
    avatarEl.innerHTML = renderAvatarHtml(person);
    avatarEl.classList.toggle('is-core-avatar', isCore);
    avatarEl.classList.toggle('is-bestfriend-avatar', !isCore && isBestFriend);

    $('graph-node-name').textContent = person.name || '未命名';
    $('graph-node-nickname').textContent = person.nickname ? `暱稱 / 英文名：${person.nickname}` : '';
    const cBadge = $('graph-node-closeness');
    cBadge.textContent = person.closeness || '一般朋友';
    cBadge.dataset.level = person.closeness || '一般朋友';
    $('graph-node-core').classList.toggle('hidden', !isCore);

    const meta = [person.company, person.jobTitle, person.region].filter(Boolean).join(' · ');
    $('graph-node-meta').textContent = meta || '尚未填寫公司與地區';
    $('graph-node-tastes').textContent =
      [person.communicationStyle, person.foodLikesDislikes, person.interests].filter(Boolean).join('；') || '無';
    $('graph-node-taboos').textContent =
      [person.nextMeetupReminder ? `📌 ${person.nextMeetupReminder}` : '', person.socialTaboos]
        .filter(Boolean)
        .join('｜') || '無';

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
    GRAPH.clearFocus();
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
      const preferredTarget = opts && opts.targetPersonId;
      const defaultTarget =
        preferredTarget && preferredTarget !== defaultSource
          ? preferredTarget
          : state.persons.find((p) => p.personId !== defaultSource)?.personId ||
            state.persons[0].personId;
      $('edge-source-select').value = defaultSource;
      $('edge-target-select').value = defaultTarget;
      $('edge-label-input').value = '';
      $('btn-delete-edge').classList.add('hidden');
    }

    syncPresetPillsActive($('edge-label-input').value);
    openModal('modal-edge');
    if (opts && opts.sourcePersonId && opts.targetPersonId) {
      setTimeout(() => $('edge-label-input').focus(), 40);
    }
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
        if (state.personViewMode === 'view') {
          const cur = state.persons.find((p) => p.personId === state.editingPersonId);
          if (cur) renderPersonViewMode(cur);
        }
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
        if (state.personViewMode === 'view') {
          const cur = state.persons.find((p) => p.personId === state.editingPersonId);
          if (cur) renderPersonViewMode(cur);
        }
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
    $('input-gemini-key').value = API.getGeminiApiKey();
    $('input-gemini-model').value = API.getGeminiModel();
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

  async function handleCopyGasQuickLink() {
    const gasUrl = $('input-gas-url').value.trim() || API.getGasUrl();
    if (!gasUrl) {
      showToast('請先輸入並儲存 GAS Web App URL', 'warn');
      return;
    }
    const base = `${global.location.origin}${global.location.pathname}`;
    const quickLink = `${base}?gas=${encodeURIComponent(gasUrl)}`;
    await copyTextToClipboard(quickLink);
    showToast('已複製帶 ?gas= 參數的免設定快速連結！', 'success');
  }

  function handleSaveGeminiConfig() {
    const key = $('input-gemini-key').value.trim();
    const model = $('input-gemini-model').value.trim() || API.DEFAULT_GEMINI_MODEL;
    API.setGeminiApiKey(key);
    API.setGeminiModel(model);

    const statusEl = $('gemini-config-status');
    statusEl.className = 'status-callout is-success';
    statusEl.textContent = key
      ? `已儲存 Gemini API Key（模型：${model}），現在可使用模式 A 自動視覺分析。`
      : `已儲存模型設定（${model}）。未填 API Key 時將自動切換為模式 B 免 API 複製提示詞。`;
    statusEl.classList.remove('hidden');
    showToast('Gemini AI 設定已儲存', 'success');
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
      btn.addEventListener('click', () => {
        if (btn.dataset.nav === 'line') {
          openLineAnalyzer({ mode: 'quick' });
        } else {
          switchView(btn.dataset.nav);
        }
      });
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
    $('btn-new-person').addEventListener('click', () => openPersonDossier(null, 'edit'));
    $('btn-empty-add-person').addEventListener('click', () => openPersonDossier(null, 'edit'));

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

    // Person view & edit controls
    $('btn-person-back').addEventListener('click', () => switchView('home'));
    $('btn-enter-person-edit').addEventListener('click', () => {
      const p = state.persons.find((x) => x.personId === state.editingPersonId);
      if (p) populatePersonForm(p, false);
      setPersonViewMode('edit');
    });
    $('btn-cancel-person-edit').addEventListener('click', () => {
      if (state.isCreatingNewPerson) {
        switchView('home');
      } else {
        const p = state.persons.find((x) => x.personId === state.editingPersonId);
        if (p) {
          populatePersonForm(p, false);
          renderPersonViewMode(p);
        }
        setPersonViewMode('view');
      }
    });
    $('btn-save-person').addEventListener('click', () => saveCurrentPerson(false, true));
    $('btn-save-inline-reminder').addEventListener('click', handleSaveInlineMeetupReminder);
    $('input-inline-meetup-reminder').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSaveInlineMeetupReminder();
      }
    });
    $('btn-clear-meetup-reminder').addEventListener('click', handleClearMeetupReminder);

    // 重要日期分頁篩選
    $('dates-filter-bar').querySelectorAll('[data-date-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.datesFilter = btn.dataset.dateFilter;
        renderDatesView();
      });
    });
    $('btn-delete-person').addEventListener('click', handleDeleteCurrentPerson);
    $('btn-duplicate-person').addEventListener('click', () => {
      if (state.editingPersonId) duplicatePerson(state.editingPersonId);
    });
    $('btn-line-analyze').addEventListener('click', async () => {
      if (state.isCreatingNewPerson) {
        const nameVal = $('input-name').value.trim();
        if (!nameVal) {
          showToast('請先填寫姓名並儲存此人物，或從首頁「💬 快速分析對話」直接分析', 'warn');
          return;
        }
        const saved = await saveCurrentPerson(true, false);
        if (!saved) return;
      }
      if (state.editingPersonId) {
        openLineAnalyzer({ mode: 'person', personId: state.editingPersonId });
      }
    });
    $('btn-person-open-graph').addEventListener('click', () => switchView('graph'));

    // Accordion live count updates
    [
      'input-food-likes-dislikes',
      'input-interests',
      'input-favorite-things-and-gifts',
      'input-social-taboos',
      'input-family-relations',
      'input-recent-goals-and-worries'
    ].forEach((fid) => {
      $(fid).addEventListener('input', updateAccordionBadges);
    });

    // 親近程度與「⭐ 標記為核心人脈」完全獨立，互不連動
    document.querySelectorAll('input[name="closeness"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        refreshPersonHeaderStatus();
      });
    });

    $('input-is-core-network').addEventListener('change', () => {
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

    // 對話分析頁事件
    $('btn-line-back').addEventListener('click', () => {
      if (state.lineAnalyzer.entryMode === 'person' && state.lineAnalyzer.lockedPersonId) {
        openPersonDossier(state.lineAnalyzer.lockedPersonId, 'view');
      } else {
        switchView('home');
      }
    });
    $('btn-line-reset').addEventListener('click', () => {
      resetLineAnalyzerState(true);
      if (state.lineAnalyzer.aiMode === 'prompt') updateLinePromptPreview();
      showToast('已清空本次輸入與分析結果', 'success');
    });
    $('btn-line-mode-api').addEventListener('click', () => setLineAiMode('api'));
    $('btn-line-mode-prompt').addEventListener('click', () => setLineAiMode('prompt'));
    $('btn-line-goto-settings').addEventListener('click', () => switchView('settings'));

    // 模式 B 對象選擇與快速新增聯絡人
    $('mode-b-person-search').addEventListener('input', () => {
      renderModeBPersonSelect();
    });
    $('mode-b-person-select').addEventListener('change', (e) => {
      state.lineAnalyzer.modeBSelectedPersonId = e.target.value;
      renderLineTargetBanner();
      updateLinePromptPreview();
      if (state.lineAnalyzer.result) {
        renderLineProfileSuggestionsList();
        updateLineSaveButtonsVisibility();
      }
    });
    $('btn-mode-b-quick-add-person').addEventListener('click', () => {
      openModal('modal-quick-add-person');
      $('quick-person-name').focus();
    });
    $('btn-save-quick-person').addEventListener('click', handleQuickAddPersonFromModeB);

    const dropzone = $('line-image-dropzone');
    const lineImgInput = $('line-image-input');
    dropzone.addEventListener('click', (evt) => {
      if (evt.target.closest('button')) return;
      lineImgInput.click();
    });
    $('btn-choose-line-images').addEventListener('click', () => lineImgInput.click());
    $('btn-clear-line-images').addEventListener('click', () => releaseLineImages());
    lineImgInput.addEventListener('change', (e) => {
      handleIncomingLineFiles(e.target.files);
      e.target.value = '';
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      handleIncomingLineFiles(e.dataTransfer && e.dataTransfer.files);
    });
    global.addEventListener('paste', (e) => {
      if (state.currentView !== 'line' || state.lineAnalyzer.aiMode !== 'api') return;
      const items = (e.clipboardData && e.clipboardData.items) || [];
      const pastedFiles = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        handleIncomingLineFiles(pastedFiles);
      }
    });

    $('line-chat-text').addEventListener('input', () => {
      if (state.lineAnalyzer.aiMode === 'prompt') updateLinePromptPreview();
    });
    $('line-scenario-input').addEventListener('input', () => {
      if (state.lineAnalyzer.aiMode === 'prompt') updateLinePromptPreview();
    });

    $('btn-run-gemini-analysis').addEventListener('click', handleRunGeminiAnalysis);
    $('btn-copy-ai-prompt').addEventListener('click', handleCopyAiPrompt);
    $('btn-parse-manual-ai').addEventListener('click', handleParseManualAiOutput);

    $('btn-line-add-profile-field').addEventListener('click', () => {
      if (!state.lineAnalyzer.result) return;
      const rows = state.lineAnalyzer.profileFieldRows || [];
      const usedKeys = new Set(rows.map((r) => r.fieldKey));
      const nextKey = LINE.PROFILE_SUGGESTION_KEYS.find((k) => !usedKeys.has(k)) || 'interests';
      rows.push({
        id: API.generateLocalId('pf'),
        selected: true,
        fieldKey: nextKey,
        value: ''
      });
      state.lineAnalyzer.profileFieldRows = rows;
      renderLineProfileSuggestionsList();
      const textareas = $('line-result-profile-suggestions').querySelectorAll('.txt-profile-sug-value');
      const lastTa = textareas[textareas.length - 1];
      if (lastTa) lastTa.focus();
    });

    $('btn-line-add-manual-intel').addEventListener('click', () => {
      if (!state.lineAnalyzer.result) return;
      state.lineAnalyzer.result.extractedIntel.push({
        id: API.generateLocalId('intel'),
        selected: true,
        recordType: 'intel',
        hasDate: false,
        dateStr: '',
        content: ''
      });
      renderLineExtractedIntelList();
    });

    $('btn-line-save-locked').addEventListener('click', handleSaveLineToLockedPerson);
    $('btn-line-open-classify').addEventListener('click', openLineClassifyModal);

    // LINE Classify Modal
    $('tab-classify-existing').addEventListener('click', () => setClassifyTab('existing'));
    $('tab-classify-new').addEventListener('click', () => setClassifyTab('new'));
    $('classify-person-search').addEventListener('input', (e) => {
      renderClassifyPersonList(e.target.value);
    });
    $('btn-confirm-classify-existing').addEventListener('click', handleConfirmClassifyExisting);
    $('btn-confirm-classify-new').addEventListener('click', handleConfirmClassifyNew);

    // Graph controls
    $('graph-cluster-select').addEventListener('change', (e) => {
      state.clusterMode = e.target.value;
      renderGraphView(true);
    });
    $('btn-open-custom-cluster').addEventListener('click', () => {
      renderCustomClustersModalList();
      openModal('modal-custom-cluster');
    });
    $('btn-open-add-edge').addEventListener('click', () => {
      if (state.graphConnectMode && state.graphConnectMode.active) {
        exitGraphConnectMode(false);
      } else {
        enterGraphConnectMode();
      }
    });
    $('btn-graph-relayout').addEventListener('click', () => GRAPH.relayout());
    $('btn-graph-fit').addEventListener('click', () => GRAPH.fit(true));
    $('btn-graph-floating-fit').addEventListener('click', () => GRAPH.fit(true));
    $('btn-graph-toggle-isolated').addEventListener('click', () => {
      state.hideIsolatedNodes = !state.hideIsolatedNodes;
      renderGraphView(false);
    });
    $('btn-graph-connect-cancel').addEventListener('click', () => exitGraphConnectMode(false));
    $('btn-graph-connect-manual').addEventListener('click', () => {
      exitGraphConnectMode(true);
      openEdgeModal({});
    });
    $('btn-graph-zoom-in').addEventListener('click', () => GRAPH.zoomBy(1.25));
    $('btn-graph-zoom-out').addEventListener('click', () => GRAPH.zoomBy(0.8));
    $('btn-graph-hint-toggle').addEventListener('click', () => {
      const pop = $('graph-hint-popover');
      const isHidden = pop.classList.toggle('hidden');
      $('btn-graph-hint-toggle').setAttribute('aria-expanded', String(!isHidden));
    });

    // Graph node card
    $('btn-node-card-close').addEventListener('click', hideGraphNodeCard);
    $('btn-node-open-profile').addEventListener('click', () => {
      if (state.selectedGraphPersonId) openPersonDossier(state.selectedGraphPersonId, 'view');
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

    // Settings & Backup
    $('btn-save-gas-url').addEventListener('click', handleSaveAndTestGasUrl);
    $('btn-copy-gas-share-link').addEventListener('click', handleCopyGasQuickLink);
    $('btn-clear-gas-url').addEventListener('click', () => {
      API.setGasUrl('');
      $('input-gas-url').value = '';
      $('gas-connection-status').classList.add('hidden');
      setSyncPill('', '未連線（僅本地）');
      renderSettingsView();
      showToast('已清除 GAS 網址', 'warn');
    });

    $('btn-toggle-gemini-key').addEventListener('click', () => {
      const inp = $('input-gemini-key');
      const isHidden = inp.type === 'password';
      inp.type = isHidden ? 'text' : 'password';
      $('btn-toggle-gemini-key').textContent = isHidden ? '隱藏' : '顯示';
    });
    $('btn-save-gemini-config').addEventListener('click', handleSaveGeminiConfig);
    $('btn-clear-gemini-key').addEventListener('click', () => {
      API.setGeminiApiKey('');
      $('input-gemini-key').value = '';
      $('gemini-config-status').classList.add('hidden');
      showToast('已清除 Gemini API Key', 'warn');
    });

    $('btn-settings-sync-now').addEventListener('click', () => syncFromCloud(false));
    $('btn-export-json').addEventListener('click', handleExportBackup);
    $('btn-trigger-import').addEventListener('click', () => $('input-import-json').click());
    $('input-import-json').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleImportBackupFile(file);
      e.target.value = '';
    });

    // External AI JSON Import (crm_import_v1)
    $('btn-home-import-json').addEventListener('click', () =>
      openJsonImportModal({ mode: 'home' })
    );
    $('btn-person-import-json').addEventListener('click', () => {
      if (!state.editingPersonId || state.isCreatingNewPerson) {
        showToast('請先儲存此人物檔案後再匯入補齊', 'warn');
        return;
      }
      openJsonImportModal({ mode: 'person', personId: state.editingPersonId });
    });
    $('btn-json-import-parse').addEventListener('click', handleParseJsonImport);
    $('btn-json-import-back').addEventListener('click', () => {
      $('json-import-step-preview').classList.add('hidden');
      $('json-import-step-input').classList.remove('hidden');
      $('json-import-textarea').focus();
    });
    $('btn-json-import-apply').addEventListener('click', handleApplyJsonImport);
    $('tab-import-mode-update').addEventListener('click', () => {
      if (state.persons.length === 0) {
        showToast('目前尚無既有人物，請使用「建立新聯絡人」', 'warn');
        return;
      }
      state.jsonImport.targetMode = 'update';
      if (!state.jsonImport.selectedPersonId) {
        state.jsonImport.selectedPersonId = state.persons[0].personId;
      }
      rebuildJsonImportPlan();
    });
    $('tab-import-mode-create').addEventListener('click', () => {
      state.jsonImport.targetMode = 'create';
      rebuildJsonImportPlan();
    });
    $('json-import-target-select').addEventListener('change', (e) => {
      state.jsonImport.selectedPersonId = e.target.value;
      if (state.jsonImport.targetMode === 'update') {
        rebuildJsonImportPlan();
      }
    });

    setupCropperEvents();
  }

  /* ==================== External AI JSON Import (crm_import_v1) ==================== */

  function openJsonImportModal(opts) {
    const mode = opts && opts.mode === 'person' && opts.personId ? 'person' : 'home';
    state.jsonImport = {
      entryMode: mode,
      lockedPersonId: mode === 'person' ? opts.personId : null,
      targetMode: mode === 'person' ? 'update' : 'create',
      selectedPersonId: mode === 'person' ? opts.personId : '',
      parsed: null,
      plan: null,
      matchReason: ''
    };

    $('json-import-textarea').value = '';
    $('json-import-error').textContent = '';
    $('json-import-error').classList.add('hidden');
    $('json-import-step-input').classList.remove('hidden');
    $('json-import-step-preview').classList.add('hidden');

    const lockBanner = $('json-import-lock-banner');
    if (mode === 'person') {
      const p = state.persons.find((x) => x.personId === opts.personId);
      lockBanner.textContent = `🔒 目前鎖定對象：${p ? p.name : '此人物'}（本次匯入將安全補齊此人的空白欄位、合併日期／紀錄，不覆蓋既有內容）`;
      lockBanner.classList.remove('hidden');
    } else {
      lockBanner.textContent = '';
      lockBanner.classList.add('hidden');
    }

    openModal('modal-json-import');
    setTimeout(() => $('json-import-textarea').focus(), 40);
  }

  function handleParseJsonImport() {
    const raw = $('json-import-textarea').value;
    const errBox = $('json-import-error');
    errBox.classList.add('hidden');
    errBox.textContent = '';

    let parsed;
    try {
      parsed = IMPORTER.parseCrmImportPayload(raw);
    } catch (err) {
      errBox.textContent = err.message || 'JSON 解析失敗，請確認格式是否正確。';
      errBox.classList.remove('hidden');
      return;
    }

    state.jsonImport.parsed = parsed;
    state.jsonImport.matchReason = '';

    if (state.jsonImport.entryMode === 'person' && state.jsonImport.lockedPersonId) {
      state.jsonImport.targetMode = 'update';
      state.jsonImport.selectedPersonId = state.jsonImport.lockedPersonId;
    } else {
      const match = IMPORTER.findMatchingPerson(parsed, state.persons);
      if (match) {
        state.jsonImport.targetMode = 'update';
        state.jsonImport.selectedPersonId = match.person.personId;
        state.jsonImport.matchReason = match.matchReason;
      } else {
        state.jsonImport.targetMode = 'create';
        state.jsonImport.selectedPersonId = state.persons[0] ? state.persons[0].personId : '';
      }
    }

    $('json-import-manual-closeness').value = '不熟';
    $('json-import-manual-core').checked = false;
    $('json-import-manual-met-occasion').value = '';
    $('json-import-new-name').value = parsed.personFields.name || '';

    rebuildJsonImportPlan();
    $('json-import-step-input').classList.add('hidden');
    $('json-import-step-preview').classList.remove('hidden');
  }

  function rebuildJsonImportPlan() {
    const { entryMode, lockedPersonId, targetMode, selectedPersonId, parsed } = state.jsonImport;
    if (!parsed) return;

    const resolvedPid = entryMode === 'person' ? lockedPersonId : selectedPersonId;
    const targetPerson =
      targetMode === 'update' && resolvedPid
        ? state.persons.find((p) => p.personId === resolvedPid) || null
        : null;

    state.jsonImport.plan = IMPORTER.buildMergePlan(
      parsed,
      targetPerson,
      state.persons,
      state.edges,
      state.records
    );
    renderJsonImportPreview(targetPerson);
  }

  function renderJsonImportPreview(targetPerson) {
    const { entryMode, targetMode, parsed, plan, matchReason } = state.jsonImport;
    if (!parsed || !plan) return;

    const isLocked = entryMode === 'person';
    const isUpdate = targetMode === 'update' && Boolean(targetPerson);

    const matchNotice = $('json-import-match-notice');
    if (isLocked && targetPerson) {
      matchNotice.textContent = `🔒 鎖定更新對象：${targetPerson.name}`;
      matchNotice.className = 'json-import-match-notice is-locked';
    } else if (matchReason) {
      matchNotice.textContent = `🎯 自動比對到既有人物（${matchReason}），您也可切換「建立新聯絡人」`;
      matchNotice.className = 'json-import-match-notice is-matched';
    } else if (state.persons.length > 0) {
      matchNotice.textContent = '未自動比對到同名／同暱稱聯絡人，預設建立新聯絡人（也可切換更新既有人物）';
      matchNotice.className = 'json-import-match-notice';
    } else {
      matchNotice.textContent = '目前清單尚無聯絡人，將建立第一位新聯絡人';
      matchNotice.className = 'json-import-match-notice';
    }

    $('json-import-mode-tabs').classList.toggle('hidden', isLocked);
    $('tab-import-mode-update').classList.toggle('is-active', targetMode === 'update');
    $('tab-import-mode-create').classList.toggle('is-active', targetMode === 'create');

    const selWrap = $('json-import-target-select-wrap');
    const sel = $('json-import-target-select');
    selWrap.classList.toggle('hidden', isLocked || targetMode !== 'update');
    if (!isLocked) {
      sel.innerHTML = state.persons
        .map(
          (p) =>
            `<option value="${escapeHtml(p.personId)}">${escapeHtml(p.name)}${
              p.nickname ? ` (${escapeHtml(p.nickname)})` : ''
            }</option>`
        )
        .join('');
      if (state.jsonImport.selectedPersonId) {
        sel.value = state.jsonImport.selectedPersonId;
      }
    }

    const newNameWrap = $('json-import-new-name-wrap');
    newNameWrap.classList.toggle('hidden', isLocked || targetMode !== 'create');
    if (!isLocked && targetMode === 'create') {
      const inpName = $('json-import-new-name');
      if (!inpName.value.trim() && parsed.personFields.name) {
        inpName.value = parsed.personFields.name;
      }
    }

    const isSocialPostMissingCloseness =
      parsed.sourceType === 'social_posts' && !('closeness' in parsed.personFields);
    const shouldShowManualMeta =
      (!isLocked && targetMode === 'create') ||
      (isSocialPostMissingCloseness && (!targetPerson || !targetPerson.closeness));
    $('json-import-manual-meta-wrap').classList.toggle('hidden', !shouldShowManualMeta);
    if (isSocialPostMissingCloseness && !matchReason && !isLocked) {
      matchNotice.textContent =
        '📱 社群貼文萃取模式（僅更新貼文有提供的欄位，缺失欄位一律保留原值不動）';
      matchNotice.className = 'json-import-match-notice is-matched';
    }

    // 1. 人物檔案欄位逐欄預覽
    const fieldsWrap = $('json-import-fields-wrap');
    const fieldsList = $('json-import-fields-list');
    if (plan.fields.length === 0) {
      fieldsWrap.classList.add('hidden');
      fieldsList.innerHTML = '';
    } else {
      fieldsWrap.classList.remove('hidden');
      fieldsList.innerHTML = plan.fields
        .map((f, idx) => {
          const valDisplay = f.isBoolean ? (f.incomingVal ? '是' : '否') : f.incomingVal;
          const statusBadge =
            f.status === 'fill'
              ? '<span class="json-import-badge is-fill">空白 → 直接填入</span>'
              : f.status === 'same'
              ? '<span class="json-import-badge is-same">內容已存在</span>'
              : '<span class="json-import-badge is-conflict">已有不同內容</span>';

          let actionSelectHtml = '';
          if (f.status === 'conflict') {
            actionSelectHtml = `
              <select class="select-control select-sm sel-import-field-action" data-f-idx="${idx}" style="padding:3px 8px;font-size:0.78rem;">
                ${f.appendable ? `<option value="append" ${f.action === 'append' ? 'selected' : ''}>附加在後（${f.joiner === '\n' ? '換行' : '／'}）</option>` : ''}
                <option value="overwrite" ${f.action === 'overwrite' ? 'selected' : ''}>覆蓋原值</option>
                <option value="skip" ${f.action === 'skip' ? 'selected' : ''}>略過不變更</option>
              </select>
            `;
          }

          const oldHtml =
            isUpdate && f.existingVal
              ? `<div class="json-import-diff-old">原有內容：${escapeHtml(f.existingVal)}</div>`
              : '';

          const inputHtml = f.isBoolean
            ? `<div class="json-import-bool-val">匯入值：<strong>${valDisplay}</strong></div>`
            : `<textarea class="form-control txt-import-field-val" data-f-idx="${idx}" rows="${valDisplay.length > 36 ? 2 : 1}">${escapeHtml(valDisplay)}</textarea>`;

          return `
            <div class="json-import-row ${f.status === 'conflict' ? 'is-conflict' : ''} ${f.status === 'same' ? 'is-muted' : ''}">
              <div class="json-import-row-head">
                <label class="checkbox-inline">
                  <input type="checkbox" class="chk-import-field" data-f-idx="${idx}" ${f.checked ? 'checked' : ''}>
                  <strong>${escapeHtml(f.label)}</strong>
                </label>
                <div class="btn-row">
                  ${statusBadge}
                  ${actionSelectHtml}
                </div>
              </div>
              ${oldHtml}
              ${inputHtml}
            </div>
          `;
        })
        .join('');

      fieldsList.querySelectorAll('.chk-import-field').forEach((chk) => {
        chk.addEventListener('change', () => {
          const f = plan.fields[Number(chk.dataset.fIdx)];
          if (!f) return;
          f.checked = chk.checked;
          if (!chk.checked) {
            f.action = 'skip';
          } else if (f.action === 'skip') {
            f.action = f.status === 'fill' ? 'fill' : f.appendable ? 'append' : 'overwrite';
          }
          renderJsonImportPreview(targetPerson);
        });
      });

      fieldsList.querySelectorAll('.sel-import-field-action').forEach((sel) => {
        sel.addEventListener('change', () => {
          const f = plan.fields[Number(sel.dataset.fIdx)];
          if (!f) return;
          f.action = sel.value;
          f.checked = sel.value !== 'skip';
          renderJsonImportPreview(targetPerson);
        });
      });

      fieldsList.querySelectorAll('.txt-import-field-val').forEach((ta) => {
        ta.addEventListener('input', () => {
          const f = plan.fields[Number(ta.dataset.fIdx)];
          if (f) f.incomingVal = ta.value;
        });
      });
    }

    // 2. customDates
    const datesWrap = $('json-import-dates-wrap');
    const datesList = $('json-import-dates-list');
    if (plan.customDates.length === 0) {
      datesWrap.classList.add('hidden');
      datesList.innerHTML = '';
    } else {
      datesWrap.classList.remove('hidden');
      datesList.innerHTML = plan.customDates
        .map(
          (d, idx) => `
            <div class="json-import-row ${d.isDuplicate ? 'is-muted' : ''}">
              <div class="json-import-row-head">
                <label class="checkbox-inline">
                  <input type="checkbox" class="chk-import-date" data-d-idx="${idx}" ${d.checked ? 'checked' : ''} ${d.isDuplicate ? 'disabled' : ''}>
                  <span><strong>${escapeHtml(d.dateStr || '未指定日期')}</strong>${d.label ? ` — ${escapeHtml(d.label)}` : ''}</span>
                </label>
                ${
                  d.isDuplicate
                    ? '<span class="json-import-badge is-same">重複已略過</span>'
                    : `<span class="json-import-badge is-fill">${d.hasYear ? '年-月-日' : '僅月-日'}</span>`
                }
              </div>
            </div>
          `
        )
        .join('');

      datesList.querySelectorAll('.chk-import-date').forEach((chk) => {
        chk.addEventListener('change', () => {
          plan.customDates[Number(chk.dataset.dIdx)].checked = chk.checked;
        });
      });
    }

    // 3. relations
    const relWrap = $('json-import-relations-wrap');
    const relList = $('json-import-relations-list');
    if (plan.relations.length === 0) {
      relWrap.classList.add('hidden');
      relList.innerHTML = '';
    } else {
      relWrap.classList.remove('hidden');
      relList.innerHTML = plan.relations
        .map((rel, idx) => {
          if (rel.status === 'missing') {
            return `
              <div class="json-import-row is-muted">
                <div class="json-import-row-head">
                  <span style="color:var(--text-muted);">🔗 ${escapeHtml(rel.targetName)}（${escapeHtml(rel.relationLabel)}）</span>
                  <span class="json-import-badge is-same">尚未建立該人物，略過連線</span>
                </div>
              </div>
            `;
          }
          return `
            <div class="json-import-row ${rel.isDuplicate ? 'is-muted' : ''}">
              <div class="json-import-row-head">
                <label class="checkbox-inline">
                  <input type="checkbox" class="chk-import-rel" data-r-idx="${idx}" ${rel.checked ? 'checked' : ''} ${rel.isDuplicate ? 'disabled' : ''}>
                  <span>🔗 與 <strong>${escapeHtml(rel.matchedPerson.name)}</strong> 建立關係「<strong>${escapeHtml(rel.relationLabel)}</strong>」</span>
                </label>
                ${
                  rel.isDuplicate
                    ? '<span class="json-import-badge is-same">已存在相同連線</span>'
                    : '<span class="json-import-badge is-fill">將建立連線</span>'
                }
              </div>
            </div>
          `;
        })
        .join('');

      relList.querySelectorAll('.chk-import-rel').forEach((chk) => {
        chk.addEventListener('change', () => {
          plan.relations[Number(chk.dataset.rIdx)].checked = chk.checked;
        });
      });
    }

    // 4. records
    const recWrap = $('json-import-records-wrap');
    const recList = $('json-import-records-list');
    if (plan.records.length === 0) {
      recWrap.classList.add('hidden');
      recList.innerHTML = '';
    } else {
      recWrap.classList.remove('hidden');
      recList.innerHTML = plan.records
        .map(
          (rec, idx) => `
            <div class="json-import-row ${rec.isDuplicate ? 'is-muted' : ''}">
              <div class="json-import-row-head">
                <label class="checkbox-inline">
                  <input type="checkbox" class="chk-import-rec" data-rec-idx="${idx}" ${rec.checked ? 'checked' : ''} ${rec.isDuplicate ? 'disabled' : ''}>
                  <span>${rec.recordType === 'interaction' ? '💬 互動紀錄' : '📝 其他情報'}${rec.hasDate && rec.dateStr ? `（${escapeHtml(rec.dateStr)}）` : ''}</span>
                </label>
                ${
                  rec.isDuplicate
                    ? '<span class="json-import-badge is-same">重複已略過</span>'
                    : '<span class="json-import-badge is-fill">將新增紀錄</span>'
                }
              </div>
              <div class="json-import-rec-content">${escapeHtml(rec.content)}</div>
            </div>
          `
        )
        .join('');

      recList.querySelectorAll('.chk-import-rec').forEach((chk) => {
        chk.addEventListener('change', () => {
          plan.records[Number(chk.dataset.recIdx)].checked = chk.checked;
        });
      });
    }
  }

  async function handleApplyJsonImport() {
    const { entryMode, lockedPersonId, targetMode, selectedPersonId, parsed, plan } =
      state.jsonImport;
    if (!parsed || !plan) return;

    const isUpdate =
      entryMode === 'person' ? Boolean(lockedPersonId) : targetMode === 'update' && Boolean(selectedPersonId);
    const existingPerson = isUpdate
      ? state.persons.find((p) => p.personId === (entryMode === 'person' ? lockedPersonId : selectedPersonId))
      : null;

    const basePerson = existingPerson
      ? { ...existingPerson }
      : API.normalizePerson({
          personId: API.generateLocalId('p'),
          name: $('json-import-new-name').value.trim() || parsed.personFields.name || '',
          closeness: $('json-import-manual-closeness').value || '不熟',
          isCoreNetwork: $('json-import-manual-core').checked,
          metOccasion: $('json-import-manual-met-occasion').value.trim(),
          updatedAt: API.getTodayDateStr()
        });

    const todayStr = API.getTodayDateStr();
    const {
      mergedPerson,
      recordsToCreate,
      relationsToCreate,
      updatedFieldCount,
      addedDatesCount
    } = IMPORTER.applyMergePlanToPerson(basePerson, plan, todayStr, API.generateLocalId);

    const manualMetaVisible = !$('json-import-manual-meta-wrap').classList.contains('hidden');
    if (manualMetaVisible) {
      const closenessProvidedInPlan = plan.fields.some(
        (f) => f.key === 'closeness' && f.checked && f.action !== 'skip'
      );
      if (!closenessProvidedInPlan) {
        mergedPerson.closeness = $('json-import-manual-closeness').value || '不熟';
        mergedPerson.isUnfamiliar = mergedPerson.closeness === '不熟';
      }
      const coreProvidedInPlan = plan.fields.some(
        (f) => f.key === 'isCoreNetwork' && f.checked && f.action !== 'skip'
      );
      if (!coreProvidedInPlan && $('json-import-manual-core').checked) {
        mergedPerson.isCoreNetwork = true;
      }
      const manualOccasion = $('json-import-manual-met-occasion').value.trim();
      const occProvidedInPlan = plan.fields.some(
        (f) => f.key === 'metOccasion' && f.checked && f.action !== 'skip'
      );
      if (manualOccasion && !occProvidedInPlan) {
        mergedPerson.metOccasion = manualOccasion;
      }
    }

    if (!isUpdate) {
      const finalName = String(mergedPerson.name || '').trim() || $('json-import-new-name').value.trim();
      if (!finalName) {
        showToast('請輸入新聯絡人姓名', 'warn');
        $('json-import-new-name').focus();
        return;
      }
      mergedPerson.name = finalName;
    }

    if (
      isUpdate &&
      updatedFieldCount === 0 &&
      addedDatesCount === 0 &&
      recordsToCreate.length === 0 &&
      relationsToCreate.length === 0
    ) {
      showToast('沒有勾選任何需要寫入的變更項目', 'warn');
      return;
    }

    const btn = $('btn-json-import-apply');
    btn.disabled = true;

    try {
      const normalizedPerson = API.normalizePerson({ ...mergedPerson, updatedAt: todayStr });
      const personRes = await API.savePerson(normalizedPerson);
      const savedPerson = personRes.person;

      const pIdx = state.persons.findIndex((p) => p.personId === savedPerson.personId);
      if (pIdx === -1) {
        state.persons.unshift(savedPerson);
      } else {
        state.persons[pIdx] = savedPerson;
      }

      let addedRecordsCount = 0;
      if (recordsToCreate.length > 0) {
        const syncRes = await API.syncFromLineAnalyzer({
          personId: savedPerson.personId,
          mergeMode: 'append',
          records: recordsToCreate,
          profileUpdates: {}
        });
        applyLineSyncToLocalState(savedPerson.personId, syncRes, {});
        addedRecordsCount = syncRes.addedRecords.length;
      }

      let addedRelationsCount = 0;
      for (let i = 0; i < relationsToCreate.length; i++) {
        const rel = relationsToCreate[i];
        const edgeRes = await API.saveEdge({
          sourcePersonId: savedPerson.personId,
          targetPersonId: rel.targetPersonId,
          relationLabel: rel.relationLabel
        });
        const savedEdge = edgeRes.edge;
        const eIdx = state.edges.findIndex((e) => e.edgeId === savedEdge.edgeId);
        if (eIdx === -1) {
          state.edges.push(savedEdge);
        } else {
          state.edges[eIdx] = savedEdge;
        }
        addedRelationsCount++;
      }

      // 確保人物的 updatedAt 更新為今日 YYYY-MM-DD
      const finalIdx = state.persons.findIndex((p) => p.personId === savedPerson.personId);
      if (finalIdx !== -1) {
        state.persons[finalIdx].updatedAt = todayStr;
      }

      persistCache();
      updateDatalists();
      closeModal('modal-json-import');

      const parts = [];
      if (!isUpdate) parts.push(`建立「${savedPerson.name}」`);
      if (updatedFieldCount > 0) parts.push(`更新 ${updatedFieldCount} 個欄位`);
      if (addedDatesCount > 0) parts.push(`新增 ${addedDatesCount} 個重要日期`);
      if (addedRecordsCount > 0) parts.push(`寫入 ${addedRecordsCount} 筆紀錄`);
      if (addedRelationsCount > 0) parts.push(`建立 ${addedRelationsCount} 條連線`);
      showToast(
        `${parts.join('、') || '已完成匯入'}${personRes.synced ? '並同步雲端！' : '（已存於本地）'}`,
        'success'
      );

      openPersonDossier(savedPerson.personId, 'view');
    } catch (err) {
      showToast(err.message || '匯入寫入失敗', 'error');
    } finally {
      btn.disabled = false;
    }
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

    const queryResult = API.consumeGasUrlFromQueryParam();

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
      if (queryResult.captured) {
        showToast('已自動套用雲端試算表網址並清除網址參數', 'success');
      }
      syncFromCloud(true);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
