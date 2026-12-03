(function (global) {
  'use strict';

  const STORAGE_KEYS = {
    GAS_URL: 'pcrm_gas_url',
    GEMINI_API_KEY: 'pcrm_gemini_key',
    GEMINI_MODEL: 'pcrm_gemini_model',
    CACHE_DATA: 'pcrm_cache_data',
    SAVED_CHIPS: 'pcrm_saved_chips',
    CUSTOM_CLUSTERS: 'pcrm_custom_clusters',
    GRAPH_POSITIONS: 'pcrm_graph_positions'
  };

  const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

  const PERSON_FIELDS = [
    'personId',
    'name',
    'nickname',
    'closeness',
    'isUnfamiliar',
    'metOccasion',
    'metYear',
    'metMonth',
    'metDay',
    'region',
    'jobTitle',
    'company',
    'bdayYear',
    'bdayMonth',
    'bdayDay',
    'customDatesJson',
    'appearancePersonality',
    'foodLikesDislikes',
    'interests',
    'favoriteThingsAndGifts',
    'socialTaboos',
    'familyRelations',
    'recentGoalsAndWorries',
    'avatarBase64',
    'updatedAt',
    'communicationStyle',
    'nextMeetupReminder',
    'isCoreNetwork'
  ];

  const EDGE_FIELDS = [
    'edgeId',
    'sourcePersonId',
    'targetPersonId',
    'relationLabel',
    'createdAt'
  ];

  const RECORD_FIELDS = [
    'recordId',
    'personId',
    'recordType',
    'hasDate',
    'dateStr',
    'content',
    'createdAt'
  ];

  function safeJsonParse(raw, fallback) {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function getTodayDateStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function generateLocalId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return `${prefix}_${global.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    }
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function toBoolean(val) {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    const s = String(val || '').trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }

  function normalizeCustomDatesJson(val) {
    if (Array.isArray(val)) return JSON.stringify(val);
    const s = String(val || '').trim();
    if (!s) return '[]';
    try {
      const parsed = JSON.parse(s);
      return Array.isArray(parsed) ? JSON.stringify(parsed) : '[]';
    } catch (e) {
      return '[]';
    }
  }

  function normalizePerson(raw) {
    const src = raw || {};
    const out = {};
    PERSON_FIELDS.forEach((field) => {
      if (field === 'isUnfamiliar' || field === 'isCoreNetwork') {
        out[field] = toBoolean(src[field]);
      } else if (field === 'customDatesJson') {
        out[field] = normalizeCustomDatesJson(src[field]);
      } else if (field === 'closeness') {
        let c = String(src[field] || '').trim();
        if (c === '核心人脈') c = '好友';
        out[field] = c || (out.isUnfamiliar ? '不熟' : '一般朋友');
      } else {
        out[field] = src[field] === null || src[field] === undefined ? '' : String(src[field]);
      }
    });
    out.isUnfamiliar = out.closeness === '不熟';
    return out;
  }

  function normalizeEdge(raw) {
    const src = raw || {};
    const out = {};
    EDGE_FIELDS.forEach((field) => {
      out[field] = src[field] === null || src[field] === undefined ? '' : String(src[field]);
    });
    return out;
  }

  function normalizeRecord(raw) {
    const src = raw || {};
    const out = {};
    RECORD_FIELDS.forEach((field) => {
      if (field === 'hasDate') {
        out[field] = toBoolean(src[field]);
      } else if (field === 'recordType') {
        const rt = String(src[field] || '').trim().toLowerCase();
        out[field] = rt === 'intel' ? 'intel' : 'interaction';
      } else {
        out[field] = src[field] === null || src[field] === undefined ? '' : String(src[field]);
      }
    });
    if (src.sourceApp !== undefined) {
      out.sourceApp = String(src.sourceApp || '').trim();
    }
    return out;
  }

  function getGasUrl() {
    return String(localStorage.getItem(STORAGE_KEYS.GAS_URL) || '').trim();
  }

  function setGasUrl(url) {
    const clean = String(url || '').trim();
    if (clean) {
      localStorage.setItem(STORAGE_KEYS.GAS_URL, clean);
    } else {
      localStorage.removeItem(STORAGE_KEYS.GAS_URL);
    }
    return clean;
  }

  function getGeminiApiKey() {
    return String(localStorage.getItem(STORAGE_KEYS.GEMINI_API_KEY) || '').trim();
  }

  function setGeminiApiKey(key) {
    const clean = String(key || '').trim();
    if (clean) {
      localStorage.setItem(STORAGE_KEYS.GEMINI_API_KEY, clean);
    } else {
      localStorage.removeItem(STORAGE_KEYS.GEMINI_API_KEY);
    }
    return clean;
  }

  function getGeminiModel() {
    return String(localStorage.getItem(STORAGE_KEYS.GEMINI_MODEL) || '').trim() || DEFAULT_GEMINI_MODEL;
  }

  function setGeminiModel(model) {
    const clean = String(model || '').trim() || DEFAULT_GEMINI_MODEL;
    localStorage.setItem(STORAGE_KEYS.GEMINI_MODEL, clean);
    return clean;
  }

  function validateGasUrl(url) {
    if (!url) {
      throw new Error('尚未設定 GAS Web App URL，請先至設定頁填入。');
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      throw new Error('GAS Web App URL 格式不正確。');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('GAS Web App URL 必須使用 https:// 開頭。');
    }
    return parsed.toString();
  }

  /**
   * 讀取網址列 ?gas=... 參數：自動寫入 localStorage 並從網址列安全清除參數
   */
  function consumeGasUrlFromQueryParam() {
    try {
      const urlObj = new URL(global.location.href);
      const gasParam = urlObj.searchParams.get('gas');
      if (!gasParam) {
        return { captured: false, url: getGasUrl() };
      }
      const trimmed = String(gasParam).trim();
      let savedUrl = '';
      if (trimmed) {
        savedUrl = validateGasUrl(trimmed);
        setGasUrl(savedUrl);
      }
      urlObj.searchParams.delete('gas');
      const cleanQuery = urlObj.searchParams.toString();
      const cleanUrl = `${urlObj.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${urlObj.hash || ''}`;
      global.history.replaceState({}, global.document.title, cleanUrl);
      return { captured: Boolean(savedUrl), url: savedUrl };
    } catch (e) {
      return { captured: false, url: getGasUrl(), error: e.message };
    }
  }

  function loadCache() {
    const parsed = safeJsonParse(localStorage.getItem(STORAGE_KEYS.CACHE_DATA), null);
    if (!parsed || typeof parsed !== 'object') {
      return {
        persons: [],
        edges: [],
        records: [],
        lastSyncedAt: '',
        serverDate: ''
      };
    }
    return {
      persons: Array.isArray(parsed.persons) ? parsed.persons.map(normalizePerson) : [],
      edges: Array.isArray(parsed.edges) ? parsed.edges.map(normalizeEdge) : [],
      records: Array.isArray(parsed.records) ? parsed.records.map(normalizeRecord) : [],
      lastSyncedAt: String(parsed.lastSyncedAt || ''),
      serverDate: String(parsed.serverDate || '')
    };
  }

  function saveCache(data) {
    const payload = {
      persons: Array.isArray(data.persons) ? data.persons.map(normalizePerson) : [],
      edges: Array.isArray(data.edges) ? data.edges.map(normalizeEdge) : [],
      records: Array.isArray(data.records) ? data.records.map(normalizeRecord) : [],
      lastSyncedAt: String(data.lastSyncedAt || ''),
      serverDate: String(data.serverDate || '')
    };
    localStorage.setItem(STORAGE_KEYS.CACHE_DATA, JSON.stringify(payload));
    return payload;
  }

  function loadSavedChips() {
    const raw = safeJsonParse(localStorage.getItem(STORAGE_KEYS.SAVED_CHIPS), []);
    return Array.isArray(raw) ? raw : [];
  }

  function saveSavedChips(chips) {
    localStorage.setItem(STORAGE_KEYS.SAVED_CHIPS, JSON.stringify(Array.isArray(chips) ? chips : []));
  }

  function loadCustomClusters() {
    const raw = safeJsonParse(localStorage.getItem(STORAGE_KEYS.CUSTOM_CLUSTERS), []);
    return Array.isArray(raw) ? raw : [];
  }

  function saveCustomClusters(clusters) {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_CLUSTERS, JSON.stringify(Array.isArray(clusters) ? clusters : []));
  }

  function loadGraphPositions() {
    const raw = safeJsonParse(localStorage.getItem(STORAGE_KEYS.GRAPH_POSITIONS), {});
    return raw && typeof raw === 'object' ? raw : {};
  }

  function saveGraphPositions(posMap) {
    localStorage.setItem(STORAGE_KEYS.GRAPH_POSITIONS, JSON.stringify(posMap || {}));
  }

  async function fetchAllData(overrideUrl) {
    const baseUrl = validateGasUrl(overrideUrl !== undefined ? String(overrideUrl).trim() : getGasUrl());
    const sep = baseUrl.includes('?') ? '&' : '?';
    const requestUrl = `${baseUrl}${sep}action=getAllData&_t=${Date.now()}`;

    const res = await fetch(requestUrl, {
      method: 'GET',
      cache: 'no-store'
    });

    if (!res.ok) {
      throw new Error(`雲端同步失敗（HTTP ${res.status}）`);
    }

    const json = await res.json();
    if (!json || json.success === false) {
      throw new Error((json && json.error) || 'GAS API 回傳錯誤');
    }

    return {
      persons: Array.isArray(json.persons) ? json.persons.map(normalizePerson) : [],
      edges: Array.isArray(json.edges) ? json.edges.map(normalizeEdge) : [],
      records: Array.isArray(json.records) ? json.records.map(normalizeRecord) : [],
      serverDate: String(json.serverDate || getTodayDateStr()),
      lastSyncedAt: new Date().toLocaleString('zh-TW', { hour12: false })
    };
  }

  async function postAction(payload) {
    const baseUrl = validateGasUrl(getGasUrl());
    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error(`雲端寫入失敗（HTTP ${res.status}）`);
    }

    const json = await res.json();
    if (!json || json.success === false) {
      throw new Error((json && json.error) || 'GAS API 寫入失敗');
    }
    return json;
  }

  async function savePerson(personInput) {
    const normalized = normalizePerson({
      ...personInput,
      personId: personInput.personId || generateLocalId('p'),
      updatedAt: getTodayDateStr()
    });

    if (getGasUrl()) {
      const resp = await postAction({
        action: 'savePerson',
        person: normalized
      });
      return {
        synced: true,
        person: resp.person ? normalizePerson(resp.person) : normalized
      };
    }

    return { synced: false, person: normalized };
  }

  async function deletePerson(personId) {
    if (getGasUrl()) {
      await postAction({
        action: 'deletePerson',
        personId
      });
      return { synced: true };
    }
    return { synced: false };
  }

  async function saveEdge(edgeInput) {
    const normalized = normalizeEdge({
      ...edgeInput,
      edgeId: edgeInput.edgeId || generateLocalId('e'),
      createdAt: edgeInput.createdAt || new Date().toISOString()
    });

    if (getGasUrl()) {
      const resp = await postAction({
        action: 'saveEdge',
        edge: normalized
      });
      return {
        synced: true,
        edge: resp.edge ? normalizeEdge(resp.edge) : normalized
      };
    }

    return { synced: false, edge: normalized };
  }

  async function deleteEdge(edgeId) {
    if (getGasUrl()) {
      await postAction({
        action: 'deleteEdge',
        edgeId
      });
      return { synced: true };
    }
    return { synced: false };
  }

  async function saveRecord(recordInput) {
    const normalized = normalizeRecord({
      ...recordInput,
      recordId: recordInput.recordId || generateLocalId('r'),
      createdAt: recordInput.createdAt || new Date().toISOString()
    });

    if (getGasUrl()) {
      const resp = await postAction({
        action: 'saveRecord',
        record: normalized
      });
      return {
        synced: true,
        record: resp.record ? normalizeRecord(resp.record) : normalized,
        personUpdatedAt: resp.personUpdatedAt || getTodayDateStr()
      };
    }

    return {
      synced: false,
      record: normalized,
      personUpdatedAt: getTodayDateStr()
    };
  }

  async function deleteRecord(recordId, personId) {
    if (getGasUrl()) {
      const resp = await postAction({
        action: 'deleteRecord',
        recordId,
        personId
      });
      return {
        synced: true,
        personUpdatedAt: resp.personUpdatedAt || getTodayDateStr()
      };
    }
    return { synced: false, personUpdatedAt: getTodayDateStr() };
  }

  async function syncFromLineAnalyzer(syncPayload) {
    const personId = String(syncPayload.personId || '').trim();
    if (!personId) {
      throw new Error('syncFromLineAnalyzer 缺少 personId');
    }

    const nowIso = new Date().toISOString();
    const preparedRecords = (syncPayload.records || [])
      .filter((r) => r && String(r.content || '').trim())
      .map((r) =>
        normalizeRecord({
          recordId: r.recordId || generateLocalId('r'),
          personId,
          recordType: r.recordType === 'interaction' ? 'interaction' : 'intel',
          hasDate: Boolean(r.hasDate),
          dateStr: r.hasDate ? String(r.dateStr || '').trim() : '',
          content: String(r.content || '').trim(),
          sourceApp: 'line_analyzer',
          createdAt: r.createdAt || nowIso
        })
      );

    const payload = {
      action: 'syncFromLineAnalyzer',
      personId,
      mergeMode: syncPayload.mergeMode || 'append',
      records: preparedRecords,
      profileUpdates: syncPayload.profileUpdates || {}
    };

    if (getGasUrl()) {
      const resp = await postAction(payload);
      return {
        synced: true,
        syncedAt: resp.syncedAt || getTodayDateStr(),
        addedRecords: Array.isArray(resp.addedRecords)
          ? resp.addedRecords.map(normalizeRecord)
          : preparedRecords,
        updatedPersons: Array.isArray(resp.updatedPersons)
          ? resp.updatedPersons.map(normalizePerson)
          : []
      };
    }

    return {
      synced: false,
      syncedAt: getTodayDateStr(),
      addedRecords: preparedRecords,
      updatedPersons: []
    };
  }

  function exportBackupJson(state) {
    const backup = {
      app: 'PersonalCRM',
      version: 2,
      exportedAt: new Date().toISOString(),
      persons: (state.persons || []).map(normalizePerson),
      edges: (state.edges || []).map(normalizeEdge),
      records: (state.records || []).map(normalizeRecord),
      savedChips: state.savedChips || [],
      customClusters: state.customClusters || []
    };
    return JSON.stringify(backup, null, 2);
  }

  function parseImportBackupJson(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new Error('JSON 解析失敗，請確認檔案格式正確。');
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('備份檔案內容無效。');
    }
    if (!Array.isArray(parsed.persons)) {
      throw new Error('備份檔案缺少 persons 陣列。');
    }
    return {
      persons: parsed.persons.map(normalizePerson),
      edges: Array.isArray(parsed.edges) ? parsed.edges.map(normalizeEdge) : [],
      records: Array.isArray(parsed.records) ? parsed.records.map(normalizeRecord) : [],
      savedChips: Array.isArray(parsed.savedChips) ? parsed.savedChips : null,
      customClusters: Array.isArray(parsed.customClusters) ? parsed.customClusters : null
    };
  }

  global.CRM_API = {
    STORAGE_KEYS,
    DEFAULT_GEMINI_MODEL,
    PERSON_FIELDS,
    EDGE_FIELDS,
    RECORD_FIELDS,
    getTodayDateStr,
    generateLocalId,
    normalizePerson,
    normalizeEdge,
    normalizeRecord,
    getGasUrl,
    setGasUrl,
    getGeminiApiKey,
    setGeminiApiKey,
    getGeminiModel,
    setGeminiModel,
    consumeGasUrlFromQueryParam,
    loadCache,
    saveCache,
    loadSavedChips,
    saveSavedChips,
    loadCustomClusters,
    saveCustomClusters,
    loadGraphPositions,
    saveGraphPositions,
    fetchAllData,
    postAction,
    savePerson,
    deletePerson,
    saveEdge,
    deleteEdge,
    saveRecord,
    deleteRecord,
    syncFromLineAnalyzer,
    exportBackupJson,
    parseImportBackupJson
  };
})(window);
