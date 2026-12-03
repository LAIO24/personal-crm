/**
 * ============================================================================
 * 人際關係與情報管理系統（Personal CRM）& LINE 對話分析助手 — 共用 GAS 後端 (Code.gs)
 * ============================================================================
 *
 * 工作表結構：
 *   1. 01_人物檔案（27 欄，updatedAt 僅記錄 YYYY-MM-DD；含 communicationStyle、nextMeetupReminder）
 *   2. 02_人物關係連線（5 欄）
 *   3. 03_互動與情報紀錄（7 欄：recordId, personId, recordType, hasDate, dateStr, content, createdAt）
 *
 * API 路由：
 *   - GET  ?action=getAllData
 *   - POST { action: "savePerson" | "deletePerson" | "saveEdge" | "deleteEdge" | "saveRecord" | "deleteRecord" | "syncFromLineAnalyzer" }
 */

const SCHEMA = {
  PERSONS: {
    name: '01_人物檔案',
    headers: [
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
    ],
    booleanFields: ['isUnfamiliar', 'isCoreNetwork'],
    dateOnlyFields: ['updatedAt']
  },
  EDGES: {
    name: '02_人物關係連線',
    headers: [
      'edgeId',
      'sourcePersonId',
      'targetPersonId',
      'relationLabel',
      'createdAt'
    ],
    booleanFields: [],
    dateOnlyFields: []
  },
  RECORDS: {
    name: '03_互動與情報紀錄',
    headers: [
      'recordId',
      'personId',
      'recordType',
      'hasDate',
      'dateStr',
      'content',
      'createdAt'
    ],
    booleanFields: ['hasDate'],
    dateOnlyFields: ['dateStr']
  }
};

const VALID_CLOSENESS = ['摯友', '好友', '一般朋友', '點頭之交', '不熟'];
const VALID_RECORD_TYPES = ['interaction', 'intel'];

const LINE_SYNC_UPDATABLE_FIELDS = [
  'nickname',
  'region',
  'jobTitle',
  'company',
  'appearancePersonality',
  'communicationStyle',
  'nextMeetupReminder',
  'foodLikesDislikes',
  'interests',
  'favoriteThingsAndGifts',
  'socialTaboos',
  'familyRelations',
  'recentGoalsAndWorries'
];

const MAX_CELL_CHARS = 50000;
const LOCK_TIMEOUT_MS = 30000;

/* ============================================================================
 * 1. 自動建表與表頭檢查
 * ============================================================================ */

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const report = [];

  Object.keys(SCHEMA).forEach(function (key) {
    const config = SCHEMA[key];
    const result = ensureSheet_(ss, config);
    report.push(config.name + '：' + result);
  });

  SpreadsheetApp.flush();
  const summary = '工作表初始化完成：\n' + report.join('\n');
  Logger.log(summary);

  return { success: true, report: report };
}

function ensureSheet_(ss, config) {
  let sheet = ss.getSheetByName(config.name);
  let status = '';

  if (!sheet) {
    sheet = ss.insertSheet(config.name);
    writeHeaders_(sheet, config.headers);
    formatSheetColumns_(sheet, config);
    status = '已新建並寫入表頭（共 ' + config.headers.length + ' 欄）';
  } else {
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();

    if (lastRow === 0 || lastCol === 0) {
      writeHeaders_(sheet, config.headers);
      formatSheetColumns_(sheet, config);
      status = '工作表為空，已寫入完整表頭';
    } else {
      const existingHeaders = sheet
        .getRange(1, 1, 1, lastCol)
        .getValues()[0]
        .map(function (h) {
          return String(h || '').trim();
        });

      const missingHeaders = config.headers.filter(function (h) {
        return existingHeaders.indexOf(h) === -1;
      });

      if (missingHeaders.length > 0) {
        const startCol = existingHeaders.length + 1;
        const neededCols = existingHeaders.length + missingHeaders.length;
        if (sheet.getMaxColumns() < neededCols) {
          sheet.insertColumnsAfter(
            sheet.getMaxColumns(),
            neededCols - sheet.getMaxColumns()
          );
        }
        sheet
          .getRange(1, startCol, 1, missingHeaders.length)
          .setValues([missingHeaders]);
        const maxRows = Math.max(sheet.getMaxRows() - 1, 1);
        missingHeaders.forEach(function (mh, offset) {
          const fmt = config.booleanFields.indexOf(mh) !== -1 ? 'General' : '@';
          sheet.getRange(2, startCol + offset, maxRows, 1).setNumberFormat(fmt);
        });
        styleHeaderRow_(sheet, neededCols);
        status = '已補齊缺少欄位：' + missingHeaders.join(', ');
      } else {
        styleHeaderRow_(sheet, lastCol);
        status = '表頭檢查通過';
      }
    }
  }

  return status;
}

function writeHeaders_(sheet, headers) {
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  styleHeaderRow_(sheet, headers.length);
  sheet.setFrozenRows(1);
}

function styleHeaderRow_(sheet, numCols) {
  const headerRange = sheet.getRange(1, 1, 1, numCols);
  headerRange
    .setFontWeight('bold')
    .setBackground('#1f2937')
    .setFontColor('#ffffff')
    .setHorizontalAlignment('center');
}

function formatSheetColumns_(sheet, config) {
  const maxRows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, maxRows, config.headers.length).setNumberFormat('@');
  config.booleanFields.forEach(function (boolField) {
    const idx = config.headers.indexOf(boolField);
    if (idx !== -1) {
      sheet.getRange(2, idx + 1, maxRows, 1).setNumberFormat('General');
    }
  });
}

function getReadySheet_(ss, config) {
  let sheet = ss.getSheetByName(config.name);
  if (!sheet || sheet.getLastRow() === 0 || sheet.getLastColumn() < config.headers.length) {
    ensureSheet_(ss, config);
    sheet = ss.getSheetByName(config.name);
  }
  return sheet;
}

/* ============================================================================
 * 2. Web App API 進入點（doGet / doPost）
 * ============================================================================ */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || '').trim();

    if (!action) {
      return jsonResponse_({
        success: true,
        message: 'Personal CRM & LINE Analyzer API is running.',
        availableGetActions: ['getAllData'],
        serverDate: getTodayStr_()
      });
    }

    switch (action) {
      case 'getAllData':
        return jsonResponse_(handleGetAllData_());
      default:
        return jsonResponse_({
          success: false,
          error: '不支援的 GET action：' + action
        });
    }
  } catch (err) {
    return jsonResponse_({
      success: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function doPost(e) {
  try {
    const body = parseRequestBody_(e);
    const action = String(body.action || '').trim();

    if (!action) {
      return jsonResponse_({
        success: false,
        error: '缺少必要參數：action'
      });
    }

    const result = withScriptLock_(function () {
      switch (action) {
        case 'savePerson':
          return handleSavePerson_(body);
        case 'deletePerson':
          return handleDeletePerson_(body);
        case 'saveEdge':
          return handleSaveEdge_(body);
        case 'deleteEdge':
          return handleDeleteEdge_(body);
        case 'saveRecord':
          return handleSaveRecord_(body);
        case 'deleteRecord':
          return handleDeleteRecord_(body);
        case 'syncFromLineAnalyzer':
          return handleSyncFromLineAnalyzer_(body);
        default:
          throw new Error('不支援的 POST action：' + action);
      }
    });

    return jsonResponse_(result);
  } catch (err) {
    return jsonResponse_({
      success: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

/* ============================================================================
 * 3. API 動作實作
 * ============================================================================ */

function handleGetAllData_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = getSpreadsheetTimeZone_(ss);

  const personsSheet = getReadySheet_(ss, SCHEMA.PERSONS);
  const edgesSheet = getReadySheet_(ss, SCHEMA.EDGES);
  const recordsSheet = getReadySheet_(ss, SCHEMA.RECORDS);

  const persons = readSheetObjects_(personsSheet, SCHEMA.PERSONS, tz)
    .filter(function (row) {
      return Boolean(row.personId);
    })
    .map(normalizePersonOutput_);

  const edges = readSheetObjects_(edgesSheet, SCHEMA.EDGES, tz).filter(function (row) {
    return Boolean(row.edgeId);
  });

  const records = readSheetObjects_(recordsSheet, SCHEMA.RECORDS, tz)
    .filter(function (row) {
      return Boolean(row.recordId);
    })
    .map(normalizeRecordOutput_);

  return {
    success: true,
    serverDate: getTodayStr_(tz),
    persons: persons,
    edges: edges,
    records: records
  };
}

function handleSavePerson_(body) {
  const payload = extractPayload_(body, 'person');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = getSpreadsheetTimeZone_(ss);
  const todayStr = getTodayStr_(tz);
  const sheet = getReadySheet_(ss, SCHEMA.PERSONS);

  const table = readRawTable_(sheet, SCHEMA.PERSONS);
  const personId = String(payload.personId || '').trim() || generateId_('p');
  const existingIndex = findRowIndexByKey_(table, 'personId', personId);
  const isNew = existingIndex === -1;

  const existingObj = isNew
    ? createEmptyObject_(SCHEMA.PERSONS.headers)
    : rowToObject_(table.headers, table.rows[existingIndex], SCHEMA.PERSONS, tz);

  const merged = {};
  SCHEMA.PERSONS.headers.forEach(function (field) {
    if (field === 'personId') {
      merged[field] = personId;
    } else if (field === 'updatedAt') {
      merged[field] = todayStr;
    } else if (field === 'customDatesJson') {
      if (payload.customDatesJson !== undefined) {
        merged[field] = normalizeCustomDatesJson_(payload.customDatesJson);
      } else if (payload.customDates !== undefined) {
        merged[field] = normalizeCustomDatesJson_(payload.customDates);
      } else {
        merged[field] = isNew
          ? '[]'
          : normalizeCustomDatesJson_(existingObj.customDatesJson);
      }
    } else if (field === 'isCoreNetwork') {
      merged[field] =
        payload.isCoreNetwork !== undefined
          ? toBoolean_(payload.isCoreNetwork)
          : isNew
          ? false
          : toBoolean_(existingObj.isCoreNetwork);
    } else if (field === 'isUnfamiliar') {
      if (payload.isUnfamiliar !== undefined) {
        merged[field] = toBoolean_(payload.isUnfamiliar);
      } else if (payload.closeness !== undefined) {
        merged[field] = String(payload.closeness).trim() === '不熟';
      } else {
        merged[field] = isNew ? false : toBoolean_(existingObj.isUnfamiliar);
      }
    } else if (field === 'closeness') {
      const rawCloseness =
        payload.closeness !== undefined
          ? String(payload.closeness || '').trim()
          : String(existingObj.closeness || '').trim();
      merged[field] = normalizeCloseness_(rawCloseness, payload.isUnfamiliar);
    } else {
      merged[field] =
        payload[field] !== undefined
          ? toStringSafe_(payload[field])
          : toStringSafe_(existingObj[field]);
    }
  });

  if (!merged.name && isNew) {
    throw new Error('新增人物時 name 為必填欄位。');
  }

  if (merged.avatarBase64 && merged.avatarBase64.length > MAX_CELL_CHARS) {
    throw new Error(
      'avatarBase64 長度（' +
        merged.avatarBase64.length +
        ' 字元）超過 Google 試算表單格 50,000 字元上限，請先壓縮圖片。'
    );
  }

  const rowValues = objectToRow_(table.headers, merged, SCHEMA.PERSONS);

  if (isNew) {
    appendRowsBatch_(sheet, table.headers, [rowValues], SCHEMA.PERSONS);
  } else {
    updateSingleRow_(
      sheet,
      existingIndex + 2,
      table.headers,
      rowValues,
      SCHEMA.PERSONS
    );
  }

  return {
    success: true,
    action: 'savePerson',
    isNew: isNew,
    person: normalizePersonOutput_(merged)
  };
}

function handleDeletePerson_(body) {
  const payload = extractPayload_(body, 'person');
  const personId = String(payload.personId || body.personId || '').trim();

  if (!personId) {
    throw new Error('deletePerson 缺少必要參數：personId');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const personsSheet = getReadySheet_(ss, SCHEMA.PERSONS);
  const edgesSheet = getReadySheet_(ss, SCHEMA.EDGES);
  const recordsSheet = getReadySheet_(ss, SCHEMA.RECORDS);

  const deletedPersons = deleteRowsByPredicate_(
    personsSheet,
    SCHEMA.PERSONS,
    function (row, idxMap) {
      return String(row[idxMap.personId] || '').trim() === personId;
    }
  );

  const deletedEdges = deleteRowsByPredicate_(
    edgesSheet,
    SCHEMA.EDGES,
    function (row, idxMap) {
      const src = String(row[idxMap.sourcePersonId] || '').trim();
      const tgt = String(row[idxMap.targetPersonId] || '').trim();
      return src === personId || tgt === personId;
    }
  );

  const deletedRecords = deleteRowsByPredicate_(
    recordsSheet,
    SCHEMA.RECORDS,
    function (row, idxMap) {
      return String(row[idxMap.personId] || '').trim() === personId;
    }
  );

  return {
    success: true,
    action: 'deletePerson',
    personId: personId,
    deleted: {
      persons: deletedPersons,
      edges: deletedEdges,
      records: deletedRecords
    }
  };
}

function handleSaveEdge_(body) {
  const payload = extractPayload_(body, 'edge');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = getSpreadsheetTimeZone_(ss);
  const nowIso = getNowIso_(tz);
  const sheet = getReadySheet_(ss, SCHEMA.EDGES);

  const table = readRawTable_(sheet, SCHEMA.EDGES);
  const edgeId = String(payload.edgeId || '').trim() || generateId_('e');
  const existingIndex = findRowIndexByKey_(table, 'edgeId', edgeId);
  const isNew = existingIndex === -1;

  const existingObj = isNew
    ? createEmptyObject_(SCHEMA.EDGES.headers)
    : rowToObject_(table.headers, table.rows[existingIndex], SCHEMA.EDGES, tz);

  const merged = {
    edgeId: edgeId,
    sourcePersonId:
      payload.sourcePersonId !== undefined
        ? String(payload.sourcePersonId || '').trim()
        : String(existingObj.sourcePersonId || '').trim(),
    targetPersonId:
      payload.targetPersonId !== undefined
        ? String(payload.targetPersonId || '').trim()
        : String(existingObj.targetPersonId || '').trim(),
    relationLabel:
      payload.relationLabel !== undefined
        ? toStringSafe_(payload.relationLabel)
        : toStringSafe_(existingObj.relationLabel),
    createdAt: isNew
      ? toStringSafe_(payload.createdAt) || nowIso
      : toStringSafe_(payload.createdAt !== undefined ? payload.createdAt : existingObj.createdAt) || nowIso
  };

  if (!merged.sourcePersonId || !merged.targetPersonId) {
    throw new Error('saveEdge 缺少必要參數：sourcePersonId 或 targetPersonId');
  }
  if (merged.sourcePersonId === merged.targetPersonId) {
    throw new Error('sourcePersonId 與 targetPersonId 不可指向同一人物。');
  }

  const rowValues = objectToRow_(table.headers, merged, SCHEMA.EDGES);

  if (isNew) {
    appendRowsBatch_(sheet, table.headers, [rowValues], SCHEMA.EDGES);
  } else {
    updateSingleRow_(
      sheet,
      existingIndex + 2,
      table.headers,
      rowValues,
      SCHEMA.EDGES
    );
  }

  return {
    success: true,
    action: 'saveEdge',
    isNew: isNew,
    edge: merged
  };
}

function handleDeleteEdge_(body) {
  const payload = extractPayload_(body, 'edge');
  const edgeId = String(payload.edgeId || body.edgeId || '').trim();

  if (!edgeId) {
    throw new Error('deleteEdge 缺少必要參數：edgeId');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getReadySheet_(ss, SCHEMA.EDGES);

  const deletedCount = deleteRowsByPredicate_(
    sheet,
    SCHEMA.EDGES,
    function (row, idxMap) {
      return String(row[idxMap.edgeId] || '').trim() === edgeId;
    }
  );

  return {
    success: true,
    action: 'deleteEdge',
    edgeId: edgeId,
    deletedCount: deletedCount
  };
}

function handleSaveRecord_(body) {
  const payload = extractPayload_(body, 'record');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = getSpreadsheetTimeZone_(ss);
  const todayStr = getTodayStr_(tz);
  const nowIso = getNowIso_(tz);
  const sheet = getReadySheet_(ss, SCHEMA.RECORDS);

  const table = readRawTable_(sheet, SCHEMA.RECORDS);
  const recordId = String(payload.recordId || '').trim() || generateId_('r');
  const existingIndex = findRowIndexByKey_(table, 'recordId', recordId);
  const isNew = existingIndex === -1;

  const existingObj = isNew
    ? createEmptyObject_(table.headers)
    : rowToObject_(table.headers, table.rows[existingIndex], SCHEMA.RECORDS, tz);

  const personId =
    payload.personId !== undefined
      ? String(payload.personId || '').trim()
      : String(existingObj.personId || '').trim();

  if (!personId) {
    throw new Error('saveRecord 缺少必要參數：personId');
  }

  const hasDate =
    payload.hasDate !== undefined
      ? toBoolean_(payload.hasDate)
      : isNew
      ? Boolean(payload.dateStr)
      : toBoolean_(existingObj.hasDate);

  const rawDateStr =
    payload.dateStr !== undefined
      ? toStringSafe_(payload.dateStr).trim()
      : toStringSafe_(existingObj.dateStr).trim();

  const merged = {
    recordId: recordId,
    personId: personId,
    recordType: normalizeRecordType_(
      payload.recordType !== undefined ? payload.recordType : existingObj.recordType,
      'interaction'
    ),
    hasDate: hasDate,
    dateStr: hasDate ? rawDateStr : '',
    content:
      payload.content !== undefined
        ? toStringSafe_(payload.content)
        : toStringSafe_(existingObj.content),
    createdAt: isNew
      ? toStringSafe_(payload.createdAt) || nowIso
      : toStringSafe_(payload.createdAt !== undefined ? payload.createdAt : existingObj.createdAt) || nowIso
  };

  if (table.idxMap.sourceApp !== undefined) {
    merged.sourceApp = toStringSafe_(payload.sourceApp || existingObj.sourceApp || 'crm');
  }

  const rowValues = objectToRow_(table.headers, merged, SCHEMA.RECORDS);

  if (isNew) {
    appendRowsBatch_(sheet, table.headers, [rowValues], SCHEMA.RECORDS);
  } else {
    updateSingleRow_(
      sheet,
      existingIndex + 2,
      table.headers,
      rowValues,
      SCHEMA.RECORDS
    );
  }

  const personIdsToTouch = [personId];
  if (!isNew && existingObj.personId && existingObj.personId !== personId) {
    personIdsToTouch.push(existingObj.personId);
  }
  touchPersonsUpdatedAt_(ss, personIdsToTouch, todayStr);

  return {
    success: true,
    action: 'saveRecord',
    isNew: isNew,
    record: normalizeRecordOutput_(merged),
    personUpdatedAt: todayStr
  };
}

function handleDeleteRecord_(body) {
  const payload = extractPayload_(body, 'record');
  const recordId = String(payload.recordId || body.recordId || '').trim();

  if (!recordId) {
    throw new Error('deleteRecord 缺少必要參數：recordId');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = getSpreadsheetTimeZone_(ss);
  const todayStr = getTodayStr_(tz);
  const sheet = getReadySheet_(ss, SCHEMA.RECORDS);

  const affectedPersonIds = [];
  const deletedCount = deleteRowsByPredicate_(
    sheet,
    SCHEMA.RECORDS,
    function (row, idxMap) {
      const matched = String(row[idxMap.recordId] || '').trim() === recordId;
      if (matched) {
        const pid = String(row[idxMap.personId] || '').trim();
        if (pid && affectedPersonIds.indexOf(pid) === -1) {
          affectedPersonIds.push(pid);
        }
      }
      return matched;
    }
  );

  const fallbackPersonId = String(payload.personId || body.personId || '').trim();
  if (affectedPersonIds.length === 0 && fallbackPersonId) {
    affectedPersonIds.push(fallbackPersonId);
  }

  if (affectedPersonIds.length > 0) {
    touchPersonsUpdatedAt_(ss, affectedPersonIds, todayStr);
  }

  return {
    success: true,
    action: 'deleteRecord',
    recordId: recordId,
    deletedCount: deletedCount,
    affectedPersonIds: affectedPersonIds,
    personUpdatedAt: affectedPersonIds.length > 0 ? todayStr : null
  };
}

function handleSyncFromLineAnalyzer_(body) {
  const items = Array.isArray(body.items) ? body.items : [body];
  if (items.length === 0) {
    throw new Error('syncFromLineAnalyzer 未提供任何更新項目。');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = getSpreadsheetTimeZone_(ss);
  const todayStr = getTodayStr_(tz);
  const nowIso = getNowIso_(tz);

  const personsSheet = getReadySheet_(ss, SCHEMA.PERSONS);
  const recordsSheet = getReadySheet_(ss, SCHEMA.RECORDS);

  const personsTable = readRawTable_(personsSheet, SCHEMA.PERSONS);
  const recordsTable = readRawTable_(recordsSheet, SCHEMA.RECORDS);

  const personRowIndexMap = {};
  const pidCol = personsTable.idxMap.personId;
  personsTable.rows.forEach(function (row, idx) {
    const pid = String(row[pidCol] || '').trim();
    if (pid) {
      personRowIndexMap[pid] = idx;
    }
  });

  const newRecordRows = [];
  const createdRecords = [];
  const updatedPersonMap = {};
  let personsModified = false;

  items.forEach(function (item, itemIdx) {
    const personId = String((item && item.personId) || '').trim();
    if (!personId) {
      throw new Error('syncFromLineAnalyzer 第 ' + (itemIdx + 1) + ' 筆缺少 personId。');
    }

    const rowIdx = personRowIndexMap[personId];
    if (rowIdx === undefined) {
      throw new Error('找不到對應的人物檔案（personId: ' + personId + '）。');
    }

    const incomingRecords = [];
    if (Array.isArray(item.records)) {
      item.records.forEach(function (r) {
        if (r) incomingRecords.push(r);
      });
    }
    if (item.record && typeof item.record === 'object') {
      incomingRecords.push(item.record);
    } else if (item.content && !item.record && !Array.isArray(item.records)) {
      incomingRecords.push({
        recordType: item.recordType || 'intel',
        hasDate: item.hasDate,
        dateStr: item.dateStr,
        content: item.content
      });
    }

    incomingRecords.forEach(function (rec) {
      const content = toStringSafe_(rec.content).trim();
      if (!content) return;

      const hasDate =
        rec.hasDate !== undefined ? toBoolean_(rec.hasDate) : Boolean(rec.dateStr);
      const dateStr = hasDate ? toStringSafe_(rec.dateStr).trim() : '';

      const recordObj = {
        recordId: String(rec.recordId || '').trim() || generateId_('r'),
        personId: personId,
        recordType: normalizeRecordType_(rec.recordType, 'intel'),
        hasDate: hasDate,
        dateStr: dateStr,
        content: content,
        createdAt: toStringSafe_(rec.createdAt) || nowIso
      };

      if (recordsTable.idxMap.sourceApp !== undefined) {
        recordObj.sourceApp = 'line_analyzer';
      }

      newRecordRows.push(objectToRow_(recordsTable.headers, recordObj, SCHEMA.RECORDS));
      createdRecords.push(normalizeRecordOutput_(recordObj));
    });

    const profileUpdates =
      item.profileUpdates && typeof item.profileUpdates === 'object'
        ? item.profileUpdates
        : item.personUpdates && typeof item.personUpdates === 'object'
        ? item.personUpdates
        : {};

    const mergeMode =
      String(item.mergeMode || body.mergeMode || 'append').toLowerCase() === 'replace'
        ? 'replace'
        : 'append';

    const personRow = personsTable.rows[rowIdx];

    LINE_SYNC_UPDATABLE_FIELDS.forEach(function (field) {
      if (profileUpdates[field] === undefined || profileUpdates[field] === null) {
        return;
      }
      const colIdx = personsTable.idxMap[field];
      if (colIdx === undefined) return;

      const incomingText = toStringSafe_(profileUpdates[field]).trim();
      if (mergeMode === 'replace') {
        personRow[colIdx] = incomingText;
      } else {
        if (!incomingText) return;
        const currentText = toStringSafe_(personRow[colIdx]).trim();
        if (!currentText) {
          personRow[colIdx] = incomingText;
        } else if (currentText.indexOf(incomingText) === -1) {
          personRow[colIdx] = currentText + '\n' + incomingText;
        }
      }
    });

    const updatedAtCol = personsTable.idxMap.updatedAt;
    if (updatedAtCol !== undefined) {
      personRow[updatedAtCol] = todayStr;
    }

    personsModified = true;
    updatedPersonMap[personId] = normalizePersonOutput_(
      rowToObject_(personsTable.headers, personRow, SCHEMA.PERSONS, tz)
    );
  });

  if (personsModified && personsTable.rows.length > 0) {
    overwriteDataRowsBatch_(
      personsSheet,
      personsTable.headers,
      personsTable.rows,
      SCHEMA.PERSONS
    );
  }

  if (newRecordRows.length > 0) {
    appendRowsBatch_(recordsSheet, recordsTable.headers, newRecordRows, SCHEMA.RECORDS);
  }

  return {
    success: true,
    action: 'syncFromLineAnalyzer',
    syncedAt: todayStr,
    addedRecordsCount: createdRecords.length,
    addedRecords: createdRecords,
    updatedPersons: Object.keys(updatedPersonMap).map(function (pid) {
      return updatedPersonMap[pid];
    })
  };
}

/* ============================================================================
 * 4. 批次資料讀寫輔助函式
 * ============================================================================ */

function readRawTable_(sheet, config) {
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), config.headers.length);

  if (lastRow === 0) {
    return {
      headers: config.headers.slice(),
      idxMap: buildHeaderIndexMap_(config.headers),
      rows: []
    };
  }

  const allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = allValues[0].map(function (h) {
    return String(h || '').trim();
  });

  return {
    headers: headers,
    idxMap: buildHeaderIndexMap_(headers),
    rows: allValues.slice(1)
  };
}

function readSheetObjects_(sheet, config, tz) {
  const table = readRawTable_(sheet, config);
  return table.rows.map(function (row) {
    return rowToObject_(table.headers, row, config, tz);
  });
}

function buildHeaderIndexMap_(headers) {
  const map = {};
  headers.forEach(function (h, i) {
    if (h) map[h] = i;
  });
  return map;
}

function findRowIndexByKey_(table, keyField, keyValue) {
  const colIdx = table.idxMap[keyField];
  if (colIdx === undefined) return -1;

  for (let i = 0; i < table.rows.length; i++) {
    if (String(table.rows[i][colIdx] || '').trim() === keyValue) {
      return i;
    }
  }
  return -1;
}

function rowToObject_(headers, row, config, tz) {
  const obj = {};
  headers.forEach(function (h, i) {
    if (!h) return;
    const val = row[i];

    if (config.booleanFields.indexOf(h) !== -1) {
      obj[h] = toBoolean_(val);
    } else if (config.dateOnlyFields.indexOf(h) !== -1) {
      obj[h] = formatDateCell_(val, tz);
    } else if (val instanceof Date) {
      obj[h] = Utilities.formatDate(val, tz, "yyyy-MM-dd'T'HH:mm:ssXXX");
    } else {
      obj[h] = val === null || val === undefined ? '' : String(val);
    }
  });
  return obj;
}

function objectToRow_(headers, obj, config) {
  return headers.map(function (h) {
    if (config.booleanFields.indexOf(h) !== -1) {
      return toBoolean_(obj[h]);
    }
    const val = obj[h];
    return val === null || val === undefined ? '' : String(val);
  });
}

function updateSingleRow_(sheet, rowNumber, headers, rowValues, config) {
  const range = sheet.getRange(rowNumber, 1, 1, headers.length);
  applyRowNumberFormats_(sheet, rowNumber, 1, headers, config);
  range.setValues([rowValues]);
}

function appendRowsBatch_(sheet, headers, rowsValues, config) {
  if (!rowsValues || rowsValues.length === 0) return;
  const startRow = Math.max(sheet.getLastRow() + 1, 2);
  applyRowNumberFormats_(sheet, startRow, rowsValues.length, headers, config);
  sheet
    .getRange(startRow, 1, rowsValues.length, headers.length)
    .setValues(rowsValues);
}

function overwriteDataRowsBatch_(sheet, headers, rowsValues, config) {
  const lastRow = sheet.getLastRow();
  const numCols = headers.length;

  if (rowsValues.length > 0) {
    applyRowNumberFormats_(sheet, 2, rowsValues.length, headers, config);
    sheet.getRange(2, 1, rowsValues.length, numCols).setValues(rowsValues);
  }

  const newLastRow = rowsValues.length + 1;
  if (lastRow > newLastRow) {
    sheet
      .getRange(newLastRow + 1, 1, lastRow - newLastRow, numCols)
      .clearContent();
  }
}

function deleteRowsByPredicate_(sheet, config, predicateFn) {
  const table = readRawTable_(sheet, config);
  if (table.rows.length === 0) return 0;

  const keptRows = [];
  let deletedCount = 0;

  table.rows.forEach(function (row) {
    if (predicateFn(row, table.idxMap)) {
      deletedCount++;
    } else {
      keptRows.push(row);
    }
  });

  if (deletedCount > 0) {
    overwriteDataRowsBatch_(sheet, table.headers, keptRows, config);
  }

  return deletedCount;
}

function touchPersonsUpdatedAt_(ss, personIds, todayStr) {
  if (!personIds || personIds.length === 0) return;

  const targetSet = {};
  personIds.forEach(function (pid) {
    if (pid) targetSet[String(pid).trim()] = true;
  });

  const sheet = getReadySheet_(ss, SCHEMA.PERSONS);
  const table = readRawTable_(sheet, SCHEMA.PERSONS);
  const pidCol = table.idxMap.personId;
  const updatedCol = table.idxMap.updatedAt;

  if (pidCol === undefined || updatedCol === undefined || table.rows.length === 0) {
    return;
  }

  const updatedColValues = [];
  let changed = false;

  table.rows.forEach(function (row) {
    const pid = String(row[pidCol] || '').trim();
    if (targetSet[pid]) {
      updatedColValues.push([todayStr]);
      changed = true;
    } else {
      updatedColValues.push([row[updatedCol]]);
    }
  });

  if (changed) {
    const colRange = sheet.getRange(2, updatedCol + 1, updatedColValues.length, 1);
    colRange.setNumberFormat('@');
    colRange.setValues(updatedColValues);
  }
}

function applyRowNumberFormats_(sheet, startRow, numRows, headers, config) {
  if (numRows <= 0) return;
  const formatsRow = headers.map(function (h) {
    return config.booleanFields.indexOf(h) !== -1 ? 'General' : '@';
  });
  const formatsMatrix = [];
  for (let i = 0; i < numRows; i++) {
    formatsMatrix.push(formatsRow);
  }
  sheet.getRange(startRow, 1, numRows, headers.length).setNumberFormats(formatsMatrix);
}

/* ============================================================================
 * 5. 共用工具與資料正規化
 * ============================================================================ */

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) {
    throw new Error('系統忙碌中，無法取得寫入鎖定，請稍後再試。');
  }
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function parseRequestBody_(e) {
  if (e && e.postData && e.postData.contents) {
    const raw = String(e.postData.contents).trim();
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch (err) {
        throw new Error('無效的 JSON 請求內容：' + err.message);
      }
    }
  }
  if (e && e.parameter && e.parameter.payload) {
    try {
      return JSON.parse(e.parameter.payload);
    } catch (err) {
      throw new Error('無效的 payload JSON：' + err.message);
    }
  }
  return (e && e.parameter) || {};
}

function extractPayload_(body, nestedKey) {
  if (body && body[nestedKey] && typeof body[nestedKey] === 'object') {
    return body[nestedKey];
  }
  if (body && body.data && typeof body.data === 'object') {
    return body.data;
  }
  return body || {};
}

function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getSpreadsheetTimeZone_(ss) {
  try {
    return (ss || SpreadsheetApp.getActiveSpreadsheet()).getSpreadsheetTimeZone() || 'Asia/Taipei';
  } catch (e) {
    return 'Asia/Taipei';
  }
}

function getTodayStr_(tz) {
  return Utilities.formatDate(new Date(), tz || getSpreadsheetTimeZone_(), 'yyyy-MM-dd');
}

function getNowIso_(tz) {
  return Utilities.formatDate(
    new Date(),
    tz || getSpreadsheetTimeZone_(),
    "yyyy-MM-dd'T'HH:mm:ssXXX"
  );
}

function formatDateCell_(val, tz) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function createEmptyObject_(headers) {
  const obj = {};
  headers.forEach(function (h) {
    obj[h] = '';
  });
  return obj;
}

function generateId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

function toBoolean_(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function toStringSafe_(val) {
  if (val === null || val === undefined) return '';
  return String(val);
}

function normalizeCloseness_(val, isUnfamiliarHint) {
  if (val === '核心人脈') {
    return '好友';
  }
  if (VALID_CLOSENESS.indexOf(val) !== -1) {
    return val;
  }
  if (isUnfamiliarHint !== undefined && toBoolean_(isUnfamiliarHint)) {
    return '不熟';
  }
  return val || '一般朋友';
}

function normalizeRecordType_(val, fallback) {
  const v = String(val || '').trim().toLowerCase();
  if (VALID_RECORD_TYPES.indexOf(v) !== -1) return v;
  return fallback || 'interaction';
}

function normalizeCustomDatesJson_(val) {
  if (Array.isArray(val)) {
    return JSON.stringify(val);
  }
  const str = String(val || '').trim();
  if (!str) return '[]';
  try {
    const parsed = JSON.parse(str);
    return Array.isArray(parsed) ? JSON.stringify(parsed) : '[]';
  } catch (e) {
    return '[]';
  }
}

function normalizePersonOutput_(obj) {
  const out = {};
  SCHEMA.PERSONS.headers.forEach(function (h) {
    if (h === 'isUnfamiliar' || h === 'isCoreNetwork') {
      out[h] = toBoolean_(obj[h]);
    } else if (h === 'closeness') {
      const c = toStringSafe_(obj[h]).trim();
      out[h] = c === '核心人脈' ? '好友' : c;
    } else if (h === 'customDatesJson') {
      out[h] = normalizeCustomDatesJson_(obj[h]);
    } else {
      out[h] = toStringSafe_(obj[h]);
    }
  });
  return out;
}

function normalizeRecordOutput_(obj) {
  const out = {};
  SCHEMA.RECORDS.headers.forEach(function (h) {
    if (h === 'hasDate') {
      out[h] = toBoolean_(obj[h]);
    } else {
      out[h] = toStringSafe_(obj[h]);
    }
  });
  if (obj.sourceApp !== undefined) {
    out.sourceApp = toStringSafe_(obj.sourceApp);
  }
  return out;
}
