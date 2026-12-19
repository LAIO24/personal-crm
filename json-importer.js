(function (global) {
  'use strict';

  const VALID_CLOSENESS = ['摯友', '好友', '一般朋友', '點頭之交', '不熟'];

  /**
   * 支援匯入的人物欄位定義：
   * - appendable: true  -> 衝突時預設「附加在後」，並支援切換「覆蓋／略過」
   * - appendable: false -> 衝突時預設「略過」，並支援切換「覆蓋」
   */
  const IMPORT_FIELD_META = [
    { key: 'name', label: '姓名', appendable: false, joiner: '' },
    { key: 'nickname', label: '暱稱 / 英文名', appendable: true, joiner: '／' },
    { key: 'closeness', label: '親近程度', appendable: false, joiner: '' },
    { key: 'isCoreNetwork', label: '⭐ 核心人脈', appendable: false, joiner: '', isBoolean: true },
    { key: 'company', label: '公司', appendable: true, joiner: '／' },
    { key: 'jobTitle', label: '職業 / 職稱', appendable: true, joiner: '／' },
    { key: 'region', label: '居住 / 活動地區', appendable: true, joiner: '／' },
    { key: 'metOccasion', label: '認識場合', appendable: true, joiner: '／' },
    { key: 'metYear', label: '認識年份', appendable: false, joiner: '' },
    { key: 'metMonth', label: '認識月份', appendable: false, joiner: '' },
    { key: 'metDay', label: '認識日期', appendable: false, joiner: '' },
    { key: 'bdayYear', label: '生日年份', appendable: false, joiner: '' },
    { key: 'bdayMonth', label: '生日月份', appendable: false, joiner: '' },
    { key: 'bdayDay', label: '生日日期', appendable: false, joiner: '' },
    { key: 'appearancePersonality', label: '外貌或性格特徵', appendable: true, joiner: '\n' },
    { key: 'communicationStyle', label: '溝通風格與偏好', appendable: true, joiner: '\n' },
    { key: 'nextMeetupReminder', label: '下次見面必聊／待辦提醒', appendable: true, joiner: '\n' },
    { key: 'foodLikesDislikes', label: '飲食偏好與禁忌', appendable: true, joiner: '\n' },
    { key: 'interests', label: '興趣與休閒', appendable: true, joiner: '\n' },
    { key: 'favoriteThingsAndGifts', label: '喜歡的事物與送禮線索', appendable: true, joiner: '\n' },
    { key: 'socialTaboos', label: '社交地雷', appendable: true, joiner: '\n' },
    { key: 'familyRelations', label: '家庭與重要關係', appendable: true, joiner: '\n' },
    { key: 'recentGoalsAndWorries', label: '近期目標與煩惱', appendable: true, joiner: '\n' }
  ];

  const IMPORT_FIELD_MAP = {};
  IMPORT_FIELD_META.forEach((m) => {
    IMPORT_FIELD_MAP[m.key] = m;
  });

  function isEmptyValue(val) {
    if (val === null || val === undefined) return true;
    if (typeof val === 'string') return val.trim() === '';
    if (Array.isArray(val)) return val.length === 0;
    return false;
  }

  function normalizeTextValue(val) {
    if (val === null || val === undefined) return '';
    if (Array.isArray(val)) {
      const items = val
        .map((x) => (x === null || x === undefined ? '' : String(x).trim()))
        .filter(Boolean);
      return items.join('、');
    }
    if (typeof val === 'object') {
      return '';
    }
    return String(val).trim();
  }

  function padTwoDigits(val) {
    const s = String(val === null || val === undefined ? '' : val).trim();
    if (!s) return '';
    const num = Number(s);
    if (!Number.isInteger(num) || num <= 0) return '';
    return String(num).padStart(2, '0');
  }

  function normalizeYear(val) {
    const s = String(val === null || val === undefined ? '' : val).trim();
    if (!s) return '';
    const m = s.match(/(\d{4})/);
    return m ? m[1] : '';
  }

  function normalizeDateString(raw) {
    const s = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!s) return '';

    const fullMatch = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
    if (fullMatch) {
      return `${fullMatch[1]}-${padTwoDigits(fullMatch[2])}-${padTwoDigits(fullMatch[3])}`;
    }

    const mdMatch = s.match(/^(\d{1,2})[\/\-.](\d{1,2})$/);
    if (mdMatch) {
      return `${padTwoDigits(mdMatch[1])}-${padTwoDigits(mdMatch[2])}`;
    }

    return s;
  }

  function extractBalancedJsonObjects(text) {
    const results = [];
    let depth = 0;
    let start = -1;
    let inString = false;
    let escapeNext = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (escapeNext) {
        escapeNext = false;
        continue;
      }
      if (inString) {
        if (ch === '\\') {
          escapeNext = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === '}') {
        if (depth > 0) {
          depth--;
          if (depth === 0 && start !== -1) {
            results.push(text.slice(start, i + 1));
            start = -1;
          }
        }
      }
    }
    return results;
  }

  function extractJsonFromText(rawText) {
    const raw = String(rawText || '').trim();
    if (!raw) {
      throw new Error('請先貼上包含 JSON 的 AI 回覆內容。');
    }

    const candidates = [];

    // 1. 擷取所有 ```json ... ``` 或 ``` ... ``` 區塊
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let fenceMatch;
    while ((fenceMatch = fenceRegex.exec(raw)) !== null) {
      if (fenceMatch[1] && fenceMatch[1].trim()) {
        candidates.push(fenceMatch[1].trim());
      }
    }

    // 2. 優先解析 fenced 區塊（若有 schema === crm_import_v1 或 person 物件立即回傳）
    let firstValidObj = null;
    for (let i = 0; i < candidates.length; i++) {
      try {
        const parsed = JSON.parse(candidates[i]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          if (
            parsed.schema === 'crm_import_v1' ||
            (parsed.person && typeof parsed.person === 'object' && !Array.isArray(parsed.person))
          ) {
            return parsed;
          }
          if (!firstValidObj) firstValidObj = parsed;
        }
      } catch (e) {
        // 繼續嘗試下一個候選區塊
      }
    }

    // 3. 嘗試直接解析整段文字
    try {
      const direct = JSON.parse(raw);
      if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
        return direct;
      }
    } catch (e) {
      // 繼續使用大括號擷取
    }

    // 4. 掃描平衡的 { ... } 物件（防止前後文字或摘要干擾）
    const balanced = extractBalancedJsonObjects(raw);
    for (let i = 0; i < balanced.length; i++) {
      try {
        const parsed = JSON.parse(balanced[i]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          if (
            parsed.schema === 'crm_import_v1' ||
            (parsed.person && typeof parsed.person === 'object' && !Array.isArray(parsed.person))
          ) {
            return parsed;
          }
          if (!firstValidObj) firstValidObj = parsed;
        }
      } catch (e) {
        // 繼續
      }
    }

    // 5. 最後嘗試最外層 { ... }
    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(raw.slice(firstBrace, lastBrace + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      } catch (e) {
        // 往下丟出中文錯誤
      }
    }

    if (firstValidObj) {
      return firstValidObj;
    }

    throw new Error(
      '無法解析 JSON 格式，請確認貼上內容包含完整的 { ... } 或 ```json ... ``` 區塊，且語法正確。'
    );
  }

  function applyConvenienceDate(personFields, rawDate, yearKey, monthKey, dayKey, allowMdOnly) {
    const normalized = normalizeDateString(rawDate);
    if (!normalized) return;

    const fullMatch = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (fullMatch) {
      if (isEmptyValue(personFields[yearKey])) personFields[yearKey] = fullMatch[1];
      if (isEmptyValue(personFields[monthKey])) personFields[monthKey] = fullMatch[2];
      if (isEmptyValue(personFields[dayKey])) personFields[dayKey] = fullMatch[3];
      return;
    }

    if (allowMdOnly) {
      const mdMatch = normalized.match(/^(\d{2})-(\d{2})$/);
      if (mdMatch) {
        if (isEmptyValue(personFields[monthKey])) personFields[monthKey] = mdMatch[1];
        if (isEmptyValue(personFields[dayKey])) personFields[dayKey] = mdMatch[2];
      }
    }
  }

  function normalizeCustomDatesList(rawList) {
    let arr = rawList;
    if (typeof rawList === 'string') {
      try {
        arr = JSON.parse(rawList);
      } catch (e) {
        arr = [];
      }
    }
    if (!Array.isArray(arr)) return [];

    return arr
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const dateStr = normalizeDateString(item.dateStr || item.date || '');
        const label = normalizeTextValue(item.label || item.title || item.name || item.desc || '');
        if (!dateStr && !label) return null;

        let hasYear;
        if (typeof item.hasYear === 'boolean') {
          hasYear = item.hasYear;
        } else {
          hasYear = /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
        }

        let finalDateStr = dateStr;
        if (!hasYear && /^\d{4}-\d{2}-\d{2}$/.test(finalDateStr)) {
          finalDateStr = finalDateStr.slice(5);
        }

        return {
          hasYear,
          dateStr: finalDateStr,
          label
        };
      })
      .filter(Boolean);
  }

  function normalizeRelationsList(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const targetName = normalizeTextValue(item.targetName || item.target || item.name || '');
        if (!targetName) return null;
        const relationLabel =
          normalizeTextValue(item.relationLabel || item.relation || item.label || '') || '關係';
        return {
          targetName,
          relationLabel
        };
      })
      .filter(Boolean);
  }

  function normalizeRecordsList(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList
      .map((item) => {
        if (!item) return null;
        if (typeof item === 'string') {
          const content = item.trim();
          if (!content) return null;
          return {
            recordType: 'intel',
            hasDate: false,
            dateStr: '',
            content
          };
        }
        if (typeof item !== 'object') return null;

        const content = normalizeTextValue(item.content || item.text || item.note || '');
        if (!content) return null;

        const rawType = String(item.recordType || item.type || '').trim().toLowerCase();
        const recordType = rawType === 'interaction' ? 'interaction' : 'intel';
        const rawDate = normalizeDateString(item.dateStr || item.date || '');
        const hasValidDate = Boolean(rawDate);
        const hasDate =
          typeof item.hasDate === 'boolean' ? item.hasDate && hasValidDate : hasValidDate;

        return {
          recordType,
          hasDate,
          dateStr: hasDate ? rawDate : '',
          content
        };
      })
      .filter(Boolean);
  }

  function parseCrmImportPayload(rawText) {
    const obj = extractJsonFromText(rawText);

    const hasValidSchema = obj && obj.schema === 'crm_import_v1';
    const hasPersonObj =
      obj && obj.person && typeof obj.person === 'object' && !Array.isArray(obj.person);

    if (!hasValidSchema && !hasPersonObj) {
      throw new Error(
        'JSON 格式不符合匯入規格：請確認包含 "schema": "crm_import_v1" 或 "person" 物件。'
      );
    }

    const rawPerson = hasPersonObj ? obj.person : {};
    const personFields = {};

    IMPORT_FIELD_META.forEach((meta) => {
      const key = meta.key;
      if (!(key in rawPerson)) return;
      const rawVal = rawPerson[key];

      if (meta.isBoolean) {
        if (typeof rawVal === 'boolean') {
          personFields[key] = rawVal;
        }
        return;
      }

      if (isEmptyValue(rawVal)) return;

      if (key === 'closeness') {
        let c = normalizeTextValue(rawVal);
        if (c === '核心人脈') c = '好友';
        if (VALID_CLOSENESS.includes(c)) {
          personFields[key] = c;
        }
        return;
      }

      if (key === 'metYear' || key === 'bdayYear') {
        const y = normalizeYear(rawVal);
        if (y) personFields[key] = y;
        return;
      }

      if (key === 'metMonth' || key === 'metDay' || key === 'bdayMonth' || key === 'bdayDay') {
        const p = padTwoDigits(rawVal);
        if (p) personFields[key] = p;
        return;
      }

      const txt = normalizeTextValue(rawVal);
      if (txt) {
        personFields[key] = txt;
      }
    });

    if (rawPerson.birthday) {
      applyConvenienceDate(personFields, rawPerson.birthday, 'bdayYear', 'bdayMonth', 'bdayDay', true);
    }
    if (rawPerson.metDate) {
      applyConvenienceDate(personFields, rawPerson.metDate, 'metYear', 'metMonth', 'metDay', false);
    }

    const customDates = normalizeCustomDatesList(
      obj.customDates !== undefined
        ? obj.customDates
        : rawPerson.customDates !== undefined
        ? rawPerson.customDates
        : rawPerson.customDatesJson
    );

    const relations = normalizeRelationsList(
      obj.relations !== undefined ? obj.relations : rawPerson.relations
    );

    const records = normalizeRecordsList(
      obj.records !== undefined ? obj.records : rawPerson.records
    );

    if (
      Object.keys(personFields).length === 0 &&
      customDates.length === 0 &&
      relations.length === 0 &&
      records.length === 0
    ) {
      throw new Error(
        'JSON 解析成功，但沒有偵測到任何非空的檔案欄位、自訂日期、關係連線或互動／情報紀錄。'
      );
    }

    return {
      schema: obj.schema || 'crm_import_v1',
      sourceType: String(obj.sourceType || '').trim(),
      personFields,
      customDates,
      relations,
      records
    };
  }

  function splitAliasTokens(str) {
    return String(str || '')
      .split(/[、\/／,，\s()（）]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }

  function matchPersonByNameOrNickname(queryName, persons, excludePersonId) {
    const target = String(queryName || '').trim().toLowerCase();
    if (!target) return null;

    const list = (persons || []).filter((p) => !excludePersonId || p.personId !== excludePersonId);

    // 1. 優先比對完整姓名
    const exactName = list.find((p) => String(p.name || '').trim().toLowerCase() === target);
    if (exactName) return { person: exactName, matchReason: `姓名吻合「${exactName.name}」` };

    // 2. 次之比對暱稱／英文名
    const exactNick = list.find((p) => {
      const tokens = splitAliasTokens(p.nickname);
      return tokens.includes(target);
    });
    if (exactNick) {
      return {
        person: exactNick,
        matchReason: `暱稱吻合「${exactNick.name} (${exactNick.nickname})」`
      };
    }

    return null;
  }

  function findMatchingPerson(parsed, persons) {
    if (!parsed || !parsed.personFields) return null;
    const incomingName = String(parsed.personFields.name || '').trim();
    const incomingNick = String(parsed.personFields.nickname || '').trim();

    if (incomingName) {
      const m1 = matchPersonByNameOrNickname(incomingName, persons);
      if (m1) return m1;
    }

    if (incomingNick) {
      const tokens = splitAliasTokens(incomingNick);
      for (let i = 0; i < tokens.length; i++) {
        const m2 = matchPersonByNameOrNickname(tokens[i], persons);
        if (m2) return m2;
      }
    }

    return null;
  }

  function parseExistingCustomDates(person) {
    if (!person || !person.customDatesJson) return [];
    try {
      const parsed = JSON.parse(person.customDatesJson);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function normalizeCompareKey(str) {
    return String(str || '').trim().toLowerCase();
  }

  function buildMergePlan(parsed, targetPerson, allPersons, allEdges, allRecords) {
    const personFields = (parsed && parsed.personFields) || {};
    const fields = [];

    IMPORT_FIELD_META.forEach((meta) => {
      if (!(meta.key in personFields)) return;
      const incomingRaw = personFields[meta.key];

      if (meta.isBoolean) {
        const hasExisting = Boolean(targetPerson);
        const existingBool = hasExisting ? Boolean(targetPerson[meta.key]) : false;
        const incomingBool = Boolean(incomingRaw);

        if (!hasExisting) {
          fields.push({
            key: meta.key,
            label: meta.label,
            isBoolean: true,
            existingVal: '',
            incomingVal: incomingBool,
            status: 'fill',
            action: 'fill',
            checked: true,
            appendable: false,
            joiner: ''
          });
        } else if (existingBool === incomingBool) {
          fields.push({
            key: meta.key,
            label: meta.label,
            isBoolean: true,
            existingVal: existingBool ? '是' : '否',
            incomingVal: incomingBool,
            status: 'same',
            action: 'skip',
            checked: false,
            appendable: false,
            joiner: ''
          });
        } else {
          fields.push({
            key: meta.key,
            label: meta.label,
            isBoolean: true,
            existingVal: existingBool ? '是' : '否',
            incomingVal: incomingBool,
            status: 'conflict',
            action: 'skip',
            checked: false,
            appendable: false,
            joiner: ''
          });
        }
        return;
      }

      const incomingVal = String(incomingRaw || '').trim();
      if (!incomingVal) return;

      const existingVal = targetPerson ? String(targetPerson[meta.key] || '').trim() : '';

      if (!targetPerson || !existingVal) {
        fields.push({
          key: meta.key,
          label: meta.label,
          isBoolean: false,
          existingVal: '',
          incomingVal,
          status: 'fill',
          action: 'fill',
          checked: true,
          appendable: meta.appendable,
          joiner: meta.joiner
        });
      } else if (
        normalizeCompareKey(existingVal) === normalizeCompareKey(incomingVal) ||
        (meta.appendable &&
          normalizeCompareKey(existingVal).includes(normalizeCompareKey(incomingVal)))
      ) {
        fields.push({
          key: meta.key,
          label: meta.label,
          isBoolean: false,
          existingVal,
          incomingVal,
          status: 'same',
          action: 'skip',
          checked: false,
          appendable: meta.appendable,
          joiner: meta.joiner
        });
      } else {
        fields.push({
          key: meta.key,
          label: meta.label,
          isBoolean: false,
          existingVal,
          incomingVal,
          status: 'conflict',
          action: meta.appendable ? 'append' : 'skip',
          checked: meta.appendable,
          appendable: meta.appendable,
          joiner: meta.joiner
        });
      }
    });

    // customDates 合併與去重
    const existingDates = parseExistingCustomDates(targetPerson);
    const existingDateKeys = new Set(
      existingDates.map(
        (d) => `${normalizeCompareKey(d && d.dateStr)}|${normalizeCompareKey(d && d.label)}`
      )
    );
    const customDates = ((parsed && parsed.customDates) || []).map((d) => {
      const k = `${normalizeCompareKey(d.dateStr)}|${normalizeCompareKey(d.label)}`;
      const isDuplicate = existingDateKeys.has(k);
      return {
        hasYear: Boolean(d.hasYear),
        dateStr: d.dateStr,
        label: d.label,
        isDuplicate,
        checked: !isDuplicate
      };
    });

    // relations 比對既有人物清單與既有連線
    const targetPersonId = targetPerson ? targetPerson.personId : null;
    const relations = ((parsed && parsed.relations) || []).map((rel) => {
      const match = matchPersonByNameOrNickname(rel.targetName, allPersons, targetPersonId);
      if (!match) {
        return {
          targetName: rel.targetName,
          relationLabel: rel.relationLabel,
          matchedPerson: null,
          status: 'missing',
          isDuplicate: false,
          checked: false
        };
      }

      const otherId = match.person.personId;
      const relLabelKey = normalizeCompareKey(rel.relationLabel);
      const isDuplicate = Boolean(
        targetPersonId &&
          (allEdges || []).some((e) => {
            const pairMatch =
              (e.sourcePersonId === targetPersonId && e.targetPersonId === otherId) ||
              (e.sourcePersonId === otherId && e.targetPersonId === targetPersonId);
            return pairMatch && normalizeCompareKey(e.relationLabel) === relLabelKey;
          })
      );

      return {
        targetName: rel.targetName,
        relationLabel: rel.relationLabel,
        matchedPerson: match.person,
        status: isDuplicate ? 'duplicate' : 'ready',
        isDuplicate,
        checked: !isDuplicate
      };
    });

    // records 寫入與去重（以 dateStr + content 完全相同判定重複）
    const existingRecords = targetPersonId
      ? (allRecords || []).filter((r) => r.personId === targetPersonId)
      : [];
    const existingRecordKeys = new Set(
      existingRecords.map((r) => {
        const dStr = r.hasDate ? normalizeDateString(r.dateStr) : '';
        return `${dStr}|${String(r.content || '').trim()}`;
      })
    );
    const seenInBatch = new Set();

    const records = ((parsed && parsed.records) || []).map((rec) => {
      const dStr = rec.hasDate ? normalizeDateString(rec.dateStr) : '';
      const key = `${dStr}|${String(rec.content || '').trim()}`;
      const isDuplicate = existingRecordKeys.has(key) || seenInBatch.has(key);
      seenInBatch.add(key);
      return {
        recordType: rec.recordType,
        hasDate: Boolean(rec.hasDate),
        dateStr: dStr,
        content: String(rec.content || '').trim(),
        isDuplicate,
        checked: !isDuplicate
      };
    });

    return {
      fields,
      customDates,
      relations,
      records
    };
  }

  function joinWithoutDuplicate(existingVal, incomingVal, joiner) {
    const cur = String(existingVal || '').trim();
    const inc = String(incomingVal || '').trim();
    if (!inc) return cur;
    if (!cur) return inc;
    if (normalizeCompareKey(cur).includes(normalizeCompareKey(inc))) return cur;
    return `${cur}${joiner || '\n'}${inc}`;
  }

  function applyMergePlanToPerson(basePerson, plan, todayStr, idGenerator) {
    const makeId =
      typeof idGenerator === 'function'
        ? idGenerator
        : (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

    const merged = { ...(basePerson || {}) };
    let updatedFieldCount = 0;

    ((plan && plan.fields) || []).forEach((f) => {
      if (!f.checked || f.action === 'skip') return;

      if (f.isBoolean) {
        merged[f.key] = Boolean(f.incomingVal);
        updatedFieldCount++;
        return;
      }

      const incoming = String(f.incomingVal || '').trim();
      if (!incoming) return;

      if (f.action === 'fill' || f.action === 'overwrite') {
        merged[f.key] = incoming;
        updatedFieldCount++;
      } else if (f.action === 'append') {
        const nextVal = joinWithoutDuplicate(merged[f.key], incoming, f.joiner);
        if (nextVal !== String(merged[f.key] || '').trim()) {
          merged[f.key] = nextVal;
          updatedFieldCount++;
        }
      }
    });

    // 合併 customDates
    const existingDates = parseExistingCustomDates(merged);
    const seenDates = new Set(
      existingDates.map(
        (d) => `${normalizeCompareKey(d && d.dateStr)}|${normalizeCompareKey(d && d.label)}`
      )
    );
    const nextDates = [...existingDates];
    let addedDatesCount = 0;

    ((plan && plan.customDates) || []).forEach((d) => {
      if (!d.checked || d.isDuplicate) return;
      const key = `${normalizeCompareKey(d.dateStr)}|${normalizeCompareKey(d.label)}`;
      if (seenDates.has(key)) return;
      seenDates.add(key);
      nextDates.push({
        id: makeId('cd'),
        hasYear: Boolean(d.hasYear),
        dateStr: d.dateStr,
        label: d.label
      });
      addedDatesCount++;
    });

    merged.customDatesJson = JSON.stringify(nextDates);
    if (!merged.closeness) {
      merged.closeness = '一般朋友';
    }
    merged.isUnfamiliar = merged.closeness === '不熟';
    merged.updatedAt = todayStr;

    const recordsToCreate = ((plan && plan.records) || [])
      .filter((r) => r.checked && !r.isDuplicate && String(r.content || '').trim())
      .map((r) => ({
        recordType: r.recordType === 'interaction' ? 'interaction' : 'intel',
        hasDate: Boolean(r.hasDate && r.dateStr),
        dateStr: r.hasDate ? r.dateStr : '',
        content: String(r.content || '').trim()
      }));

    const relationsToCreate = ((plan && plan.relations) || [])
      .filter((rel) => rel.checked && !rel.isDuplicate && rel.matchedPerson)
      .map((rel) => ({
        targetPersonId: rel.matchedPerson.personId,
        targetName: rel.matchedPerson.name,
        relationLabel: rel.relationLabel || '關係'
      }));

    return {
      mergedPerson: merged,
      recordsToCreate,
      relationsToCreate,
      updatedFieldCount,
      addedDatesCount
    };
  }

  global.CRM_IMPORT = {
    IMPORT_FIELD_META,
    extractJsonFromText,
    parseCrmImportPayload,
    findMatchingPerson,
    buildMergePlan,
    applyMergePlanToPerson
  };
})(window);
