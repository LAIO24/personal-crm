(function (global) {
  'use strict';

  const MAX_WIDTH = 1080;
  const JPEG_QUALITY = 0.75;

  const PROFILE_SUGGESTION_KEYS = [
    'nickname',
    'company',
    'jobTitle',
    'region',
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

  const PROFILE_FIELD_LABELS = {
    nickname: '暱稱 / 英文名',
    company: '公司',
    jobTitle: '職業 / 職稱',
    region: '居住 / 活動地區',
    appearancePersonality: '外貌或性格特徵',
    communicationStyle: '溝通風格與偏好',
    nextMeetupReminder: '下次見面必聊／待辦提醒',
    foodLikesDislikes: '飲食偏好與禁忌',
    interests: '興趣與休閒',
    favoriteThingsAndGifts: '喜歡的事物與送禮線索',
    socialTaboos: '社交地雷',
    familyRelations: '家庭與重要關係',
    recentGoalsAndWorries: '近期目標與煩惱'
  };

  /**
   * 同時套用於模式 A System Prompt 與模式 B 複製範本的通用判讀與終極防背景誤判規則
   */
  const SYSTEM_INSTRUCTION_RULES = [
    '你是一位擅長人際溝通、職場與生活情商分析的「Personal CRM 對話策略顧問」。請使用繁體中文回答。',
    '',
    '【通訊軟體判讀規則】',
    '截圖可能來自 LINE、Instagram、Messenger、WhatsApp 或其他通訊軟體，無論氣泡顏色為何，一律以「右側氣泡／訊息為我（使用者），左側氣泡／訊息為對方」進行判讀。若為多張截圖，請依對話時序整合分析。',
    '',
    '【嚴格視覺排除與貼圖辨識規則】',
    '1. 絕對忽略聊天室背景圖（桌布插畫、卡通人物、照片）、主題裝飾與手機狀態列——這些皆為使用者本人的介面設定，嚴禁誤判為對方的喜好，也嚴禁誤判為「使用者或對方傳送的貼圖」。',
    '2. 辨識「真實貼圖」的強制標準：只有旁邊緊鄰著獨立時間戳記（如 14:25）或「已讀」字樣（或各通訊軟體對應的傳送時間／已讀標記）的圖案，才算真實傳送的貼圖。凡是周圍沒有獨立時間戳記、被氣泡部分遮擋、或出現在氣泡縫隙中的卡通／插畫圖案，100% 都是背景桌布，分析時必須完全無視，不得在任何分析或回覆建議中提及。',
    '3. 僅能從左側對方實際說出的文字氣泡，或明確帶有時間戳記的對方傳送圖片／連結中萃取對方的喜好、禁忌與新情報；貼圖僅用於輔助判斷當下語氣，不可單憑貼圖角色推論對方喜好。'
  ].join('\n');

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  /**
   * 使用 HTML5 Canvas 將圖片等比例縮放至最大寬度 1080px、JPEG 品質 0.75，並立即釋放暫存 URL
   */
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        reject(new Error('請選擇有效的圖片檔案。'));
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      const img = new Image();

      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          let targetW = origW;
          let targetH = origH;

          if (origW > MAX_WIDTH) {
            targetW = MAX_WIDTH;
            targetH = Math.round((origH * MAX_WIDTH) / origW);
          }

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
          const base64 = dataUrl.split(',')[1] || '';
          const compressedBytes = Math.round((base64.length * 3) / 4);

          canvas.width = 0;
          canvas.height = 0;
          URL.revokeObjectURL(objectUrl);

          resolve({
            id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name || 'screenshot.jpg',
            originalBytes: file.size || 0,
            compressedBytes,
            width: targetW,
            height: targetH,
            dataUrl,
            base64
          });
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          reject(err);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`無法讀取圖片「${file.name}」`));
      };

      img.src = objectUrl;
    });
  }

  function formatPersonContext(person, records) {
    if (!person) {
      return '（未指定特定聯絡人 — 一般對話分析；請依據對話內容自行判別對方語氣與背景線索。）';
    }

    const lines = [
      `姓名：${person.name || '未填寫'}${person.nickname ? `（暱稱/英文名：${person.nickname}）` : ''}`,
      `親近程度：${person.closeness || '一般朋友'}${person.isCoreNetwork ? '（⭐ 核心人脈）' : ''}${person.closeness === '不熟' ? '（⚠️ 對方較不熟，請嚴格注意分寸與禮貌界線）' : ''}`
    ];

    if (person.company || person.jobTitle || person.region) {
      lines.push(
        `背景：${[person.company, person.jobTitle, person.region].filter(Boolean).join(' / ')}`
      );
    }
    if (person.metOccasion) lines.push(`認識場合：${person.metOccasion}`);
    if (person.nextMeetupReminder) lines.push(`📌 下次見面必聊／待辦提醒：${person.nextMeetupReminder}`);
    if (person.communicationStyle) lines.push(`🗣️ 溝通風格與偏好：${person.communicationStyle}`);
    if (person.appearancePersonality) lines.push(`外貌或性格特徵：${person.appearancePersonality}`);
    if (person.foodLikesDislikes) lines.push(`飲食偏好與禁忌：${person.foodLikesDislikes}`);
    if (person.interests) lines.push(`興趣與休閒：${person.interests}`);
    if (person.favoriteThingsAndGifts) lines.push(`喜歡的事物與送禮線索：${person.favoriteThingsAndGifts}`);
    if (person.socialTaboos) lines.push(`⚠️ 社交地雷：${person.socialTaboos}`);
    if (person.familyRelations) lines.push(`家庭與重要關係：${person.familyRelations}`);
    if (person.recentGoalsAndWorries) lines.push(`近期目標與煩惱：${person.recentGoalsAndWorries}`);

    // 取最近 5 筆互動與其他情報紀錄
    const recentRecs = (records || []).slice(0, 5);
    if (recentRecs.length > 0) {
      lines.push('最近 5 筆互動與其他情報紀錄：');
      recentRecs.forEach((r) => {
        const tag = r.recordType === 'interaction' ? '互動紀錄' : '其他情報';
        const datePart = r.hasDate && r.dateStr ? `[${r.dateStr}] ` : '';
        lines.push(`- (${tag}) ${datePart}${r.content}`);
      });
    }

    return lines.join('\n');
  }

  function buildAnalysisPrompt(options) {
    const person = options.person || null;
    const records = options.records || [];
    const chatText = String(options.chatText || '').trim();
    const scenario = String(options.scenario || '').trim();
    const forApiJson = Boolean(options.forApiJson);
    const todayStr = options.todayStr || new Date().toISOString().slice(0, 10);

    const personContext = formatPersonContext(person, records);

    const sections = [];

    if (!forApiJson) {
      // 模式 B 複製範本：完整放入相同之通用判讀與嚴格視覺排除規則
      sections.push(SYSTEM_INSTRUCTION_RULES, '');
    }

    sections.push(
      '請務必結合下方對象既有檔案中的「溝通風格與偏好」、性格、喜好、社交地雷、親近程度與近期狀態進行分析；若對方標記為「不熟」或點頭之交，回覆應避免過度越界或踩雷。',
      '',
      '【對象背景檔案】',
      personContext,
      '',
      `【目前情境 / 我想達成的目標】\n${scenario || '（未特別指定，請依據對話自然延續關係並提供最佳應對建議）'}`,
      '',
      `【對話文字內容 / 補充說明】\n${chatText || (forApiJson ? '（無額外純文字，請直接讀取截圖中的對話氣泡）' : '（我會直接將通訊軟體截圖或對話一併貼給你分析）')}`,
      '',
      `【今天日期】${todayStr}`
    );

    if (forApiJson) {
      sections.push(
        '',
        '【輸出格式要求】',
        '請嚴格只回傳單一合法 JSON 物件（不要加上任何 Markdown 說明文字），結構如下：',
        '{',
        '  "moodAndSubtext": "綜合分析對方目前的情緒狀態、對我的態度熱度、潛台詞與需注意的溝通眉角（約 80~180 字）",',
        '  "replies": [',
        '    { "tone": "溫和親切", "message": "可直接複製貼上發送的回覆訊息", "reason": "為什麼這樣回" },',
        '    { "tone": "幽默輕鬆", "message": "可直接複製貼上發送的回覆訊息", "reason": "為什麼這樣回" },',
        '    { "tone": "理性得體", "message": "可直接複製貼上發送的回覆訊息", "reason": "為什麼這樣回" }',
        '  ],',
        '  "extractedIntel": [',
        '    { "recordType": "intel", "hasDate": false, "dateStr": "", "content": "僅從左側對方文字氣泡或帶時間戳記的對方圖片/連結中萃取之具體新情報" }',
        '  ],',
        '  "profileSuggestions": {',
        '    "nickname": "", "company": "", "jobTitle": "", "region": "",',
        '    "appearancePersonality": "", "communicationStyle": "", "nextMeetupReminder": "",',
        '    "foodLikesDislikes": "", "interests": "",',
        '    "favoriteThingsAndGifts": "", "socialTaboos": "", "familyRelations": "", "recentGoalsAndWorries": ""',
        '  }',
        '}',
        '- replies 必須固定提供 3 種不同語氣的回覆。',
        '- extractedIntel 中，若是明確發生的互動事件或約定請設 recordType 為 "interaction" 並填 dateStr (YYYY-MM-DD)；若為喜好、近況、背景線索則設為 "intel"（無明確日期則 hasDate 為 false）。若無新情報可回傳空陣列。',
        '- profileSuggestions 僅填入「本次對話中由對方明確提及的新資訊」，沒有就留空字串 ""。'
      );
    } else {
      sections.push(
        '',
        '【請依以下三個部分輸出分析結果】',
        '1. **對方情緒與潛台詞分析**：結合上述背景與溝通風格，說明對方目前心情、互動意願與隱藏顧慮。',
        '2. **3 種不同語氣的建議回覆**（請給可直接複製傳送的訊息）：',
        '   - 語氣一：溫和親切',
        '   - 語氣二：幽默輕鬆',
        '   - 語氣三：理性得體',
        '3. **本次對話萃取的新情報與可補充檔案**：僅根據左側對方明確文字訊息或帶時間戳記之對方內容，條列出對方提到的喜好、地雷、近況或約定提醒（嚴禁將聊天室背景桌布或無時間戳記插畫當作情報）。',
        '',
        '（若方便，也請在回答最末端附上一份 ```json ... ``` 格式的結構化摘要，包含 moodAndSubtext、replies、extractedIntel、profileSuggestions，方便我貼回 CRM 系統一鍵歸檔。）'
      );
    }

    return sections.join('\n');
  }

  function normalizeAiResult(rawObj) {
    const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};

    const moodAndSubtext = String(
      obj.moodAndSubtext || obj.mood || obj.analysis || ''
    ).trim();

    let replies = Array.isArray(obj.replies) ? obj.replies : [];
    replies = replies
      .map((item, idx) => {
        if (typeof item === 'string') {
          return {
            tone: `建議語氣 ${idx + 1}`,
            message: item.trim(),
            reason: ''
          };
        }
        return {
          tone: String((item && item.tone) || `建議語氣 ${idx + 1}`).trim(),
          message: String((item && (item.message || item.text || item.reply)) || '').trim(),
          reason: String((item && item.reason) || '').trim()
        };
      })
      .filter((r) => r.message);

    const extractedIntel = (Array.isArray(obj.extractedIntel) ? obj.extractedIntel : [])
      .map((item, idx) => {
        if (typeof item === 'string') {
          return {
            id: `ai_intel_${idx}_${Date.now()}`,
            selected: true,
            recordType: 'intel',
            hasDate: false,
            dateStr: '',
            content: item.trim()
          };
        }
        const rt =
          String((item && item.recordType) || '').toLowerCase() === 'interaction'
            ? 'interaction'
            : 'intel';
        const dateStr = String((item && item.dateStr) || '').trim();
        const hasDate =
          item && item.hasDate !== undefined ? Boolean(item.hasDate) : Boolean(dateStr);
        return {
          id: `ai_intel_${idx}_${Date.now()}`,
          selected: true,
          recordType: rt,
          hasDate: hasDate && Boolean(dateStr),
          dateStr: hasDate ? dateStr : '',
          content: String((item && item.content) || '').trim()
        };
      })
      .filter((i) => i.content);

    const rawSug =
      obj.profileSuggestions && typeof obj.profileSuggestions === 'object'
        ? obj.profileSuggestions
        : {};
    const profileSuggestions = {};
    PROFILE_SUGGESTION_KEYS.forEach((key) => {
      const val = String(rawSug[key] || '').trim();
      if (val) profileSuggestions[key] = val;
    });

    return {
      moodAndSubtext,
      replies,
      extractedIntel,
      profileSuggestions
    };
  }

  function extractJsonBlock(text) {
    const raw = String(text || '').trim();
    if (!raw) throw new Error('AI 未回傳任何內容');

    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch (e) {
        // 繼續往下嘗試
      }
    }

    try {
      return JSON.parse(raw);
    } catch (e) {
      const firstBrace = raw.indexOf('{');
      const lastBrace = raw.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        const sliced = raw.slice(firstBrace, lastBrace + 1);
        return JSON.parse(sliced);
      }
      throw new Error('無法解析 AI 回傳的 JSON 格式');
    }
  }

  async function analyzeWithGemini(options) {
    const apiKey = String(options.apiKey || '').trim();
    const model = String(options.model || '').trim() || 'gemini-3.8-flash';
    const images = Array.isArray(options.images) ? options.images : [];
    const prompt = String(options.prompt || '');

    if (!apiKey) {
      throw new Error('請先至「設定與備份」填入 Gemini API Key，或切換為模式 B 免 API 複製提示詞。');
    }

    const parts = [{ text: prompt }];
    images.forEach((img) => {
      if (img && img.base64) {
        parts.push({
          inline_data: {
            mime_type: 'image/jpeg',
            data: img.base64
          }
        });
      }
    });

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: SYSTEM_INSTRUCTION_RULES }]
        },
        contents: [
          {
            role: 'user',
            parts
          }
        ],
        generationConfig: {
          temperature: 0.45,
          responseMimeType: 'application/json'
        }
      })
    });

    const json = await res.json().catch(() => null);

    if (!res.ok) {
      const apiMsg =
        (json && json.error && json.error.message) || `Gemini API 錯誤（HTTP ${res.status}）`;
      throw new Error(apiMsg);
    }

    const candidateText =
      json &&
      json.candidates &&
      json.candidates[0] &&
      json.candidates[0].content &&
      Array.isArray(json.candidates[0].content.parts)
        ? json.candidates[0].content.parts
            .map((p) => p.text || '')
            .join('\n')
            .trim()
        : '';

    if (!candidateText) {
      throw new Error('Gemini 未回傳有效分析文字，請稍後重試或檢查模型名稱。');
    }

    const parsed = extractJsonBlock(candidateText);
    return normalizeAiResult(parsed);
  }

  function parseManualAiResponse(text) {
    const raw = String(text || '').trim();
    if (!raw) {
      throw new Error('請先貼上 Google AI / Gemini 的回覆內容。');
    }

    try {
      const jsonObj = extractJsonBlock(raw);
      return normalizeAiResult(jsonObj);
    } catch (e) {
      const lines = raw
        .split(/\r?\n/)
        .map((l) => l.replace(/^[\-\*•\d\.\)\s]+/, '').trim())
        .filter((l) => l.length >= 4);

      if (lines.length === 0) {
        throw new Error('無法辨識貼上內容，請確認包含分析文字或 JSON 摘要。');
      }

      return normalizeAiResult({
        moodAndSubtext: lines[0],
        replies: [],
        extractedIntel: lines.map((line) => ({
          recordType: 'intel',
          hasDate: false,
          dateStr: '',
          content: line
        })),
        profileSuggestions: {}
      });
    }
  }

  global.CRM_LINE = {
    MAX_WIDTH,
    JPEG_QUALITY,
    SYSTEM_INSTRUCTION_RULES,
    PROFILE_SUGGESTION_KEYS,
    PROFILE_FIELD_LABELS,
    formatBytes,
    compressImageFile,
    buildAnalysisPrompt,
    analyzeWithGemini,
    parseManualAiResponse,
    normalizeAiResult
  };
})(window);
