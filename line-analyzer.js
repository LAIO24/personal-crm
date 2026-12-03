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
    foodLikesDislikes: '飲食偏好與禁忌',
    interests: '興趣與休閒',
    favoriteThingsAndGifts: '喜歡的事物與送禮線索',
    socialTaboos: '社交地雷',
    familyRelations: '家庭與重要關係',
    recentGoalsAndWorries: '近期目標與煩惱'
  };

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

          // 立即清理畫布參考以利垃圾回收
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
      return '（目前為外部快速分析模式，尚未指定既有聯絡人檔案；請依據對話內容自行判別對方身份與背景線索。）';
    }

    const lines = [
      `姓名：${person.name || '未填寫'}${person.nickname ? `（暱稱/英文名：${person.nickname}）` : ''}`,
      `親近程度：${person.closeness || '一般朋友'}${person.isUnfamiliar ? '（⚠️ 標記為不熟，請注意分寸與禮貌界線）' : ''}`
    ];

    if (person.company || person.jobTitle || person.region) {
      lines.push(
        `背景：${[person.company, person.jobTitle, person.region].filter(Boolean).join(' / ')}`
      );
    }
    if (person.metOccasion) lines.push(`認識場合：${person.metOccasion}`);
    if (person.appearancePersonality) lines.push(`外貌或性格特徵：${person.appearancePersonality}`);
    if (person.foodLikesDislikes) lines.push(`飲食偏好與禁忌：${person.foodLikesDislikes}`);
    if (person.interests) lines.push(`興趣與休閒：${person.interests}`);
    if (person.favoriteThingsAndGifts) lines.push(`喜歡的事物與送禮線索：${person.favoriteThingsAndGifts}`);
    if (person.socialTaboos) lines.push(`⚠️ 社交地雷：${person.socialTaboos}`);
    if (person.familyRelations) lines.push(`家庭與重要關係：${person.familyRelations}`);
    if (person.recentGoalsAndWorries) lines.push(`近期目標與煩惱：${person.recentGoalsAndWorries}`);

    const recentRecs = (records || []).slice(0, 8);
    if (recentRecs.length > 0) {
      lines.push('近期互動與情報紀錄：');
      recentRecs.forEach((r) => {
        const tag = r.recordType === 'interaction' ? '互動' : '情報';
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
    const hasImages = Boolean(options.hasImages);
    const forApiJson = Boolean(options.forApiJson);
    const todayStr = options.todayStr || new Date().toISOString().slice(0, 10);

    const personContext = formatPersonContext(person, records);

    const sections = [
      '你是一位擅長人際溝通、職場與生活情商分析的「Personal CRM 對話策略顧問」。請使用繁體中文回答。',
      '',
      '【重要視覺與角色判讀規則】',
      hasImages
        ? '- 我會提供 LINE 對話截圖：截圖中「右側綠色氣泡」是我（使用者本人）說的話，「左側白色氣泡（附對方頭像）」是對方說的話。若有多張截圖，請依對話時序整合判讀。'
        : '- 若貼上的純文字對話有標示方向，請區分「我」與「對方」的發言立場。',
      '- 請務必結合下方對象既有檔案中的喜好、社交地雷、親近程度與近期狀態進行分析；若對方標記為「不熟」或點頭之交，回覆應避免過度越界或踩雷。',
      '',
      '【對象背景檔案】',
      personContext,
      '',
      `【目前情境 / 我想達成的目標】\n${scenario || '（未特別指定，請依據對話自然延續關係並提供最佳應對建議）'}`,
      '',
      `【對話文字補充】\n${chatText || '（無額外純文字，請直接讀取截圖中的對話內容）'}`,
      '',
      `【今天日期】${todayStr}`
    ];

    if (forApiJson) {
      sections.push(
        '',
        '【輸出格式要求】',
        '請嚴格只回傳單一合法 JSON 物件（不要加上任何 Markdown 說明文字），結構如下：',
        '{',
        '  "moodAndSubtext": "綜合分析對方目前的情緒狀態、對我的態度熱度、潛台詞與需注意的溝通眉角（約 80~180 字）",',
        '  "replies": [',
        '    { "tone": "溫和親切", "message": "可直接複製貼上發送的 LINE 回覆訊息", "reason": "為什麼這樣回" },',
        '    { "tone": "幽默輕鬆", "message": "可直接複製貼上發送的 LINE 回覆訊息", "reason": "為什麼這樣回" },',
        '    { "tone": "理性得體", "message": "可直接複製貼上發送的 LINE 回覆訊息", "reason": "為什麼這樣回" }',
        '  ],',
        '  "extractedIntel": [',
        '    { "recordType": "intel", "hasDate": false, "dateStr": "", "content": "從對話中萃取出的具體新情報（喜好、禁忌、近況、行程線索等）" }',
        '  ],',
        '  "profileSuggestions": {',
        '    "nickname": "", "company": "", "jobTitle": "", "region": "",',
        '    "appearancePersonality": "", "foodLikesDislikes": "", "interests": "",',
        '    "favoriteThingsAndGifts": "", "socialTaboos": "", "familyRelations": "", "recentGoalsAndWorries": ""',
        '  }',
        '}',
        '- replies 必須固定提供 3 種不同語氣的回覆。',
        '- extractedIntel 中，若是明確發生的互動事件或約定請設 recordType 為 "interaction" 並填 dateStr (YYYY-MM-DD)；若為喜好、近況、背景線索則設為 "intel"（無明確日期則 hasDate 為 false）。若無新情報可回傳空陣列。',
        '- profileSuggestions 僅填入「本次對話中新發現、且原本檔案未記載或需補充」的欄位，沒有就留空字串 ""。'
      );
    } else {
      sections.push(
        '',
        '【請依以下三個部分輸出分析結果】',
        '1. **對方情緒與潛台詞分析**：結合上述背景，說明對方目前心情、互動意願與隱藏顧慮。',
        '2. **3 種不同語氣的建議回覆**（請給可直接複製傳送的 LINE 訊息）：',
        '   - 語氣一：溫和親切',
        '   - 語氣二：幽默輕鬆',
        '   - 語氣三：理性得體',
        '3. **本次對話萃取的新情報與可補充檔案**：條列出對方提到的喜好、地雷、家庭/工作近況或約會行程。',
        '',
        '（若方便，也請在回答最末端附上一份 ```json ... ``` 格式的結構化摘要，包含 moodAndSubtext、replies、extractedIntel、profileSuggestions，方便我一鍵貼回 CRM 系統自動歸檔。）'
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

    // 先嘗試匹配 ```json ... ``` 區塊
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch (e) {
        // 繼續往下嘗試
      }
    }

    // 嘗試直接整段解析
    try {
      return JSON.parse(raw);
    } catch (e) {
      // 尋找最外層大括號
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
        contents: [
          {
            role: 'user',
            parts
          }
        ],
        generationConfig: {
          temperature: 0.5,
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

  /**
   * 匯入模式 B 手動貼回的 AI 結果（支援 JSON 或條列純文字）
   */
  function parseManualAiResponse(text) {
    const raw = String(text || '').trim();
    if (!raw) {
      throw new Error('請先貼上 Google AI / Gemini 的回覆內容。');
    }

    try {
      const jsonObj = extractJsonBlock(raw);
      return normalizeAiResult(jsonObj);
    } catch (e) {
      // 若使用者只貼回純文字段落，將每一行非空條列轉為可勾選情報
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
