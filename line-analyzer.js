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

  const PROFILE_FIELD_ALIASES = {
    nickname: ['nickname', 'nick', '暱稱', '英文名', '綽號', '暱稱英文名'],
    company: ['company', 'org', 'organization', '公司', '任職公司', '單位'],
    jobTitle: ['jobtitle', 'title', 'role', 'occupation', '職稱', '職業', '職業職稱', '工作', '職務'],
    region: ['region', 'location', 'city', 'area', '地區', '居住地', '活動地區', '居住活動地區', '城市'],
    appearancePersonality: [
      'appearancepersonality',
      'personality',
      'appearance',
      '外貌',
      '性格',
      '個性',
      '外貌或性格特徵',
      '外貌特徵',
      '性格特徵',
      '特質'
    ],
    communicationStyle: [
      'communicationstyle',
      'style',
      '溝通風格',
      '溝通風格與偏好',
      '說話風格',
      '回訊習慣',
      '溝通偏好'
    ],
    nextMeetupReminder: [
      'nextmeetupreminder',
      'reminder',
      'followup',
      'todo',
      '下次見面必聊',
      '下次見面必聊待辦提醒',
      '待辦提醒',
      '必聊',
      '見面提醒',
      '下次見面提醒'
    ],
    foodLikesDislikes: [
      'foodlikesdislikes',
      'food',
      'diet',
      '飲食',
      '飲食偏好',
      '飲食禁忌',
      '飲食偏好與禁忌',
      '飲食習慣',
      '食物偏好'
    ],
    interests: ['interests', 'interest', 'hobby', 'hobbies', '興趣', '興趣與休閒', '嗜好', '休閒'],
    favoriteThingsAndGifts: [
      'favoritethingsandgifts',
      'favorites',
      'gifts',
      '喜歡的事物',
      '喜歡的事物與送禮線索',
      '送禮',
      '送禮線索',
      '偏好品牌'
    ],
    socialTaboos: ['socialtaboos', 'taboo', 'taboos', '地雷', '社交地雷', '禁忌', '避諱', '雷區'],
    familyRelations: ['familyrelations', 'family', '家庭', '家庭與重要關係', '家庭關係', '家人'],
    recentGoalsAndWorries: [
      'recentgoalsandworries',
      'goals',
      'worries',
      'recent',
      '近期目標與煩惱',
      '近期目標',
      '近期煩惱',
      '目標與煩惱',
      '近期動態',
      '近況',
      '煩惱'
    ]
  };

  function normalizeAliasToken(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[\s*_`【】\[\]()（）:：\-—_\/／、，,]/g, '');
  }

  const ALIAS_TO_CANONICAL_KEY = (() => {
    const map = {};
    PROFILE_SUGGESTION_KEYS.forEach((key) => {
      map[normalizeAliasToken(key)] = key;
      map[normalizeAliasToken(PROFILE_FIELD_LABELS[key])] = key;
      (PROFILE_FIELD_ALIASES[key] || []).forEach((alias) => {
        map[normalizeAliasToken(alias)] = key;
      });
    });
    return map;
  })();

  function resolveProfileFieldKey(rawKey) {
    if (!rawKey) return null;
    if (PROFILE_SUGGESTION_KEYS.includes(rawKey)) return rawKey;
    return ALIAS_TO_CANONICAL_KEY[normalizeAliasToken(rawKey)] || null;
  }

  function stringifyFieldValue(val) {
    if (val === undefined || val === null) return '';
    if (Array.isArray(val)) {
      const items = val.map((x) => stringifyFieldValue(x)).filter(Boolean);
      if (items.length === 0) return '';
      const hasLong = items.some((s) => s.length > 18);
      return items.join(hasLong ? '\n' : '、');
    }
    if (typeof val === 'object') {
      return Object.values(val)
        .map((x) => stringifyFieldValue(x))
        .filter(Boolean)
        .join('、');
    }
    return String(val).trim();
  }

  function mergeFieldText(existing, incoming) {
    const cur = String(existing || '').trim();
    const inc = String(incoming || '').trim();
    if (!inc) return cur;
    if (!cur) return inc;
    if (cur.includes(inc)) return cur;
    if (inc.includes(cur)) return inc;
    return `${cur}\n${inc}`;
  }

  function detectFieldFromPrefixedLine(text) {
    const clean = String(text || '')
      .replace(/^[\-\*•\s]+/, '')
      .trim();
    if (!clean) return null;

    const match = clean.match(
      /^(?:【([^】]{1,28})】|\[([^\]]{1,28})\]|\*\*([^*]{1,28})\*\*\s*[：:]?|([^：:\n]{1,22})\s*[：:])\s*(.+)$/
    );
    if (!match) return null;

    const keyPart = (match[1] || match[2] || match[3] || match[4] || '').trim();
    const valPart = (match[5] || '').trim();
    if (!keyPart || !valPart) return null;
    if (/^https?$/i.test(keyPart) || /^\d+$/.test(keyPart)) return null;

    const fieldKey = resolveProfileFieldKey(keyPart);
    if (!fieldKey) return null;
    return { fieldKey, value: valPart };
  }

  function inferProfileFieldFromContent(text) {
    const raw = String(text || '')
      .replace(/^[\-\*•\s]+/, '')
      .trim();
    if (!raw) return null;

    const prefixed = detectFieldFromPrefixedLine(raw);
    if (prefixed) return prefixed;

    const rules = [
      { key: 'socialTaboos', re: /(地雷|忌諱|反感|討厭別人|最怕被問|不要提|避開話題|踩雷|大忌)/ },
      { key: 'nextMeetupReminder', re: /(下次見面|下次碰面|必聊|待辦提醒|記得帶|記得問|要還給|約好下次)/ },
      {
        key: 'communicationStyle',
        re: /(溝通風格|回訊習慣|說話習慣|語氣偏好|長話短說|不喜歡語音|偏好文字|不愛講電話|吃軟不吃硬|愛開玩笑)/
      },
      {
        key: 'foodLikesDislikes',
        re: /(不吃|忌口|過敏|素食|吃素|無糖|微糖|去冰|愛喝|愛吃|喜歡吃|喜歡喝|討厭吃|愛店|最愛.*(咖啡|茶|酒|甜點|料理|餐廳|火鍋|拉麵))/
      },
      {
        key: 'favoriteThingsAndGifts',
        re: /(送禮|想買|心願清單|喜歡的品牌|常用香氛|喜歡.*(禮物|花|香水|公仔|品牌))/
      },
      {
        key: 'interests',
        re: /(興趣|喜歡打|常去.*(運動|登山|爬山|露營|游泳|健身|跑步|瑜伽|看展|聽團|看電影|攝影|烘焙|旅遊)|週末常|最近迷上|匹克球|羽球|高爾夫|網球)/
      },
      {
        key: 'familyRelations',
        re: /(家人|爸爸|媽媽|父親|母親|哥哥|姊姊|弟弟|妹妹|老婆|老公|太太|先生|女友|男友|兒子|女兒|小孩|寵物|養了(?:貓|狗))/
      },
      {
        key: 'recentGoalsAndWorries',
        re: /(最近在忙|近期目標|煩惱|壓力大|準備(?:考試|面試|轉職|搬家|專案)|想離職|換工作|身體不適|失眠|專案趕工|近期計畫)/
      },
      { key: 'company', re: /(任職於|新公司是|跳槽到|在.+公司(?:工作|上班))/ },
      {
        key: 'jobTitle',
        re: /(職稱是|轉職成為|擔任.*(?:工程師|經理|主管|設計師|顧問|總監|老師|醫師))/
      },
      {
        key: 'region',
        re: /(住在|搬到|出沒於|目前在.*(?:台北|新北|桃園|台中|台南|高雄|新竹|國外))/
      },
      { key: 'appearancePersonality', re: /(個性|性格|脾氣|外貌特徵|內向|外向|細心|慢熟|幽默|直爽)/ }
    ];

    for (let i = 0; i < rules.length; i++) {
      if (rules[i].re.test(raw)) {
        return { fieldKey: rules[i].key, value: raw };
      }
    }
    return null;
  }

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
    '3. 僅能從左側對方實際說出的文字氣泡，或明確帶有時間戳記的對方傳送圖片／連結中萃取對方的喜好、禁忌與新情報；貼圖僅用於輔助判斷當下語氣，不可單憑貼圖角色推論對方喜好。',
    '',
    '【📅 有日期事件與紀念日重點萃取規則】',
    '請仔細掃描對話文字（包含過往回憶、即將到來的計畫與閒聊提及），優先並獨立整理所有帶有明確或可推算日期的事件，涵蓋：',
    '1. 對象本人生日（是否含出生年份；若僅提到年齡，可標註「推估年份待確認」）。',
    '2. 周遭人物與寵物生日（例如：伴侶、配偶、父母、手足、小孩、親友、同事、寵物生日——必須明確寫出對象是誰，嚴禁誤記成目標聯絡人本人）。',
    '3. 週年與紀念日（例如：結婚週年、交往紀念日、入職週年、領養寵物紀念日、開幕日、忌日）。',
    '4. 一次性重要日期與約定（例如：聚餐見面日、婚禮、面試、考試、搬家、旅遊出國區間、開刀/回診、交稿/截止日）。',
    '',
    '【防誤判與日期分類規範】',
    '- 區分「我」與「對方」的生日：右側氣泡（我）說「你生日快到了」是指對方；左側氣泡（對方）說「你生日快到了」是指使用者本人，後者不可記為對方生日。',
    '- 訊息發送時間 ≠ 事件日期：對話氣泡旁的系統時間戳記或頂部狀態列日期僅代表發訊時間，不可直接當成事件日期；若截圖看不出訊息是哪一天發送的，不要硬算「下週三／明天」，改保留原文並標註 dateStatus: "relative_unknown"（待確認實際日期）。',
    '- 區分重複週期：MD（每年重複，格式 MM-DD）用於生日、紀念日、週年、忌日；YMD（特定年月日，格式 YYYY-MM-DD）用於一次性約定、旅遊、考試、典禮、特定某一年發生的紀念起始日（若已知起始年可一併備註）。',
    '- 農曆與不完整日期處理：若對話提到農曆日期（如「農曆八月十五」）或只有月份／模糊時段（如「下個月中」「射手座」），請原樣標記並加上（農曆）或（僅知月份／待確認），不可硬轉為國曆具體日。',
    '- 禁止腦補與視覺雜訊干擾：背景圖案、節慶貼圖、手機狀態列日期或未提及的年份一律不可推測補齊。'
  ].join('\n');

  const DATE_EXTRACTION_RULES = [
    '【📅 有日期事件與紀念日重點萃取規則】',
    '請仔細掃描對話文字（包含過往回憶、即將到來的計畫與閒聊提及），優先並獨立整理所有帶有明確或可推算日期的事件（對象本人生日、周遭人物與寵物生日、週年與紀念日、一次性重要日期與約定）。',
    '- 區分「我」與「對方」的生日；周遭人物／寵物生日必須寫明對象，嚴禁誤記為目標聯絡人本人。',
    '- 訊息發送時間 ≠ 事件日期；缺基準日不可硬算明天／下週，改標 dateStatus: "relative_unknown"。',
    '- MD（MM-DD）為每年重複；YMD（YYYY-MM-DD）為特定年月日。',
    '- 農曆與模糊日期原樣保留並加註（農曆）或（僅知月份／待確認），不可硬轉國曆或腦補年份。'
  ].join('\n');

  function getLocalDateWithWeekday(dateStrOverride) {
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    let dt;
    if (dateStrOverride && /^\d{4}-\d{2}-\d{2}$/.test(String(dateStrOverride).trim())) {
      const parts = String(dateStrOverride).trim().split('-').map(Number);
      dt = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      dt = new Date();
    }
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    const w = weekdays[dt.getDay()];
    return `${y}-${m}-${d}（週${w}）`;
  }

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

    // 帶入現有生日與自訂重要日期清單，避免重複回報並提示標註「待確認更新」
    const bdayParts = [];
    if (person.bdayYear) bdayParts.push(`${person.bdayYear}年`);
    if (person.bdayMonth) bdayParts.push(`${Number(person.bdayMonth)}月`);
    if (person.bdayDay) bdayParts.push(`${Number(person.bdayDay)}日`);
    if (bdayParts.length > 0) {
      lines.push(`🎂 已記錄生日：${bdayParts.join('')}`);
    }

    let existingCustomDates = [];
    if (person.customDatesJson) {
      try {
        const parsedDates = JSON.parse(person.customDatesJson);
        if (Array.isArray(parsedDates)) {
          existingCustomDates = parsedDates.filter((d) => d && (d.dateStr || d.label));
        }
      } catch (e) {
        existingCustomDates = [];
      }
    }
    if (existingCustomDates.length > 0) {
      lines.push('📅 已記錄的重要日期清單（請勿重複回報相同項目；若發現矛盾或更精確資訊如補齊出生年份，請標註「待確認更新」）：');
      existingCustomDates.forEach((d) => {
        lines.push(`- [${d.dateStr || '未指定'}] ${d.label || ''}`.trim());
      });
    } else if (bdayParts.length > 0) {
      lines.push('（提示：請勿重複回報已記錄的生日；若發現矛盾或補齊出生年份，請標註「待確認更新」。）');
    }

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
    const todayAnchor = getLocalDateWithWeekday(options.todayStr);

    const personContext = formatPersonContext(person, records);

    const sections = [];

    if (!forApiJson) {
      // 模式 B 複製範本：完整放入相同之通用判讀、視覺排除與日期萃取規則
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
      `【今天基準日期】${todayAnchor}（請一律以此本地日期與星期作為換算「明天／下週／下個月」等相對日期的基準）`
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
        '  "dateEvents": [',
        '    {',
        '      "category": "self_birthday | other_birthday | anniversary | event",',
        '      "isRecurring": true,',
        '      "format": "MD | YMD",',
        '      "date": "05-20",',
        '      "yearIfKnown": "1995",',
        '      "isLunar": false,',
        '      "dateStatus": "exact | estimated | relative_unknown",',
        '      "label": "老婆生日（小美）",',
        '      "rawQuote": "我老婆 5/20 生日要帶她吃大餐",',
        '      "suggestNextMeetup": false',
        '    }',
        '  ],',
        '  "profileSuggestions": {',
        '    "nickname": "", "company": "", "jobTitle": "", "region": "",',
        '    "appearancePersonality": "", "communicationStyle": "", "nextMeetupReminder": "",',
        '    "foodLikesDislikes": "", "interests": "",',
        '    "favoriteThingsAndGifts": "", "socialTaboos": "", "familyRelations": "", "recentGoalsAndWorries": ""',
        '  },',
        '  "extractedIntel": [',
        '    { "recordType": "interaction", "hasDate": true, "dateStr": "YYYY-MM-DD", "content": "僅放明確發生過的互動事件或約定，或完全無法歸入上述 13 個欄位之零星情報" }',
        '  ]',
        '}',
        '- replies 必須固定提供 3 種不同語氣的回覆。',
        '- dateEvents 請獨立列出對話中所有新出現（或矛盾需「待確認更新」）的生日、周遭人物／寵物生日、紀念日、一次性約定事件；若無則回傳 `[]`。',
        '- **【重要分類規則 — 直接歸位至人物檔案欄位】**：凡是從左側對方訊息得知的暱稱、公司、職稱、地區、外貌性格、溝通風格、下次見面必聊／待辦提醒、飲食偏好與禁忌、興趣休閒、喜歡的事物／送禮線索、社交地雷、家庭關係、近期目標與煩惱，**一律直接精簡填入 `profileSuggestions` 對應欄位（若原檔案已有相同內容則不重複填；沒有新資訊就留空 ""），絕對不要重複塞進 `extractedIntel`**。',
        '- `extractedIntel` 僅保留兩類：(1) 明確發生過的互動事件或具體約定（`recordType: "interaction"`, `hasDate: true`, `dateStr: "YYYY-MM-DD"`）；(2) 確實無法對應到上方 13 個欄位的零星背景補充（`recordType: "intel"`, `hasDate: false`）。若所有新資訊都已歸位至 `profileSuggestions` 與 `dateEvents`，`extractedIntel` 請直接回傳 `[]`。'
      );
    } else {
      sections.push(
        '',
        '【請依以下四個部分輸出分析結果】',
        '1. **對方情緒與潛台詞分析**：結合上述背景與溝通風格，說明對方目前心情、互動意願與隱藏顧慮。',
        '2. **3 種不同語氣的建議回覆**（請給可直接複製傳送的訊息）：',
        '   - 語氣一：溫和親切',
        '   - 語氣二：幽默輕鬆',
        '   - 語氣三：理性得體',
        '3. **📅 有日期事件與紀念日整理**：獨立列出對象本人生日、周遭人物／寵物生日（寫明對象）、週年紀念日與一次性約定；並註明是否為農曆、缺基準日（`relative_unknown`）或與已記錄日期衝突需「待確認更新」。',
        '4. **依人物檔案欄位自動分類整理**：僅根據左側對方明確文字訊息或帶時間戳記之對方內容（嚴禁將背景桌布插畫當作情報），將本次對話得知的新資訊直接分類到以下欄位名稱（沒有的省略）：暱稱、公司、職稱、地區、外貌性格、溝通風格與偏好、下次見面必聊／待辦提醒、飲食偏好與禁忌、興趣與休閒、喜歡的事物與送禮線索、社交地雷、家庭與重要關係、近期目標與煩惱；若有明確日期的互動紀錄才另外條列。',
        '',
        '【重要】請務必在回答最後面附上一份 ```json ... ``` 結構化區塊（含 `dateEvents` 與 `profileSuggestions`，方便 CRM 系統一鍵直接填入各欄位與重要日期）：',
        '```json',
        '{',
        '  "moodAndSubtext": "情緒與潛台詞摘要",',
        '  "replies": [',
        '    { "tone": "溫和親切", "message": "...", "reason": "..." },',
        '    { "tone": "幽默輕鬆", "message": "...", "reason": "..." },',
        '    { "tone": "理性得體", "message": "...", "reason": "..." }',
        '  ],',
        '  "dateEvents": [',
        '    {',
        '      "category": "self_birthday | other_birthday | anniversary | event",',
        '      "isRecurring": true,',
        '      "format": "MD | YMD",',
        '      "date": "05-20",',
        '      "yearIfKnown": "",',
        '      "isLunar": false,',
        '      "dateStatus": "exact | estimated | relative_unknown",',
        '      "label": "",',
        '      "rawQuote": "",',
        '      "suggestNextMeetup": false',
        '    }',
        '  ],',
        '  "profileSuggestions": {',
        '    "nickname": "", "company": "", "jobTitle": "", "region": "",',
        '    "appearancePersonality": "", "communicationStyle": "", "nextMeetupReminder": "",',
        '    "foodLikesDislikes": "", "interests": "",',
        '    "favoriteThingsAndGifts": "", "socialTaboos": "", "familyRelations": "", "recentGoalsAndWorries": ""',
        '  },',
        '  "extractedIntel": []',
        '}',
        '```'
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

    const rawSug =
      obj.profileSuggestions && typeof obj.profileSuggestions === 'object'
        ? obj.profileSuggestions
        : obj.profileUpdates && typeof obj.profileUpdates === 'object'
        ? obj.profileUpdates
        : {};
    const profileSuggestions = {};
    Object.keys(rawSug).forEach((rawKey) => {
      const canonicalKey = resolveProfileFieldKey(rawKey);
      if (!canonicalKey) return;
      const val = stringifyFieldValue(rawSug[rawKey]);
      if (val) {
        profileSuggestions[canonicalKey] = mergeFieldText(profileSuggestions[canonicalKey], val);
      }
    });

    const rawIntel = (Array.isArray(obj.extractedIntel) ? obj.extractedIntel : [])
      .map((item, idx) => {
        if (typeof item === 'string') {
          return {
            id: `ai_intel_${idx}_${Date.now()}`,
            selected: true,
            recordType: 'intel',
            hasDate: false,
            dateStr: '',
            targetField: '',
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
          targetField: String((item && (item.targetField || item.field)) || '').trim(),
          content: String((item && item.content) || '').trim()
        };
      })
      .filter((i) => i.content);

    // 將未帶日期且可對應到 13 個檔案欄位的 intel 自動歸位至 profileSuggestions，避免全部擠在情報區
    const extractedIntel = [];
    rawIntel.forEach((item) => {
      const explicitKey = resolveProfileFieldKey(item.targetField);
      if (explicitKey) {
        profileSuggestions[explicitKey] = mergeFieldText(
          profileSuggestions[explicitKey],
          item.content
        );
        return;
      }
      if (item.recordType === 'intel' && !item.hasDate) {
        const inferred = inferProfileFieldFromContent(item.content);
        if (inferred && inferred.fieldKey && inferred.value) {
          profileSuggestions[inferred.fieldKey] = mergeFieldText(
            profileSuggestions[inferred.fieldKey],
            inferred.value
          );
          return;
        }
      }
      extractedIntel.push({
        id: item.id,
        selected: item.selected,
        recordType: item.recordType,
        hasDate: item.hasDate,
        dateStr: item.dateStr,
        content: item.content
      });
    });

    const VALID_CATEGORIES = ['self_birthday', 'other_birthday', 'anniversary', 'event'];
    const VALID_STATUSES = ['exact', 'estimated', 'relative_unknown'];
    const dateEvents = (Array.isArray(obj.dateEvents) ? obj.dateEvents : [])
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const label = String(item.label || '').trim();
        const date = String(item.date || '').trim();
        const rawQuote = String(item.rawQuote || '').trim();
        if (!label && !date && !rawQuote) return null;

        const rawCat = String(item.category || '').trim().toLowerCase();
        const category = VALID_CATEGORIES.includes(rawCat) ? rawCat : 'event';
        const isRecurring =
          typeof item.isRecurring === 'boolean'
            ? item.isRecurring
            : category !== 'event';
        const rawFmt = String(item.format || '').trim().toUpperCase();
        const format =
          rawFmt === 'YMD' || rawFmt === 'MD'
            ? rawFmt
            : /^\d{4}-\d{2}-\d{2}$/.test(date)
            ? 'YMD'
            : 'MD';
        const yearIfKnown = String(item.yearIfKnown || '').trim();
        const isLunar = Boolean(item.isLunar) || /農曆/.test(date) || /農曆/.test(label);
        const rawStatus = String(item.dateStatus || '').trim().toLowerCase();
        const dateStatus = VALID_STATUSES.includes(rawStatus) ? rawStatus : 'exact';
        const suggestNextMeetup = Boolean(item.suggestNextMeetup);

        const isStandardDate = /^\d{4}-\d{2}-\d{2}$/.test(date) || /^\d{2}-\d{2}$/.test(date);
        let targetDest;
        if (isLunar || dateStatus === 'relative_unknown' || !isStandardDate) {
          targetDest = 'intel';
        } else if (category === 'self_birthday') {
          targetDest = 'birthday';
        } else {
          targetDest = 'custom_date';
        }

        return {
          id: `ai_de_${idx}_${Date.now()}`,
          selected: true,
          category,
          isRecurring,
          format,
          date,
          yearIfKnown,
          isLunar,
          dateStatus,
          label: label || (category === 'self_birthday' ? '對象生日' : '重要日期'),
          rawQuote,
          suggestNextMeetup,
          addToNextMeetup: suggestNextMeetup,
          targetDest
        };
      })
      .filter(Boolean);

    return {
      moodAndSubtext,
      replies,
      dateEvents,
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
      const rawLines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      if (rawLines.length === 0) {
        throw new Error('無法辨識貼上內容，請確認包含分析文字或 JSON 摘要。');
      }

      const moodRe = /^(?:#+\s*)?(?:\*\*)?(?:1[\.、\)]|一、)\s*.*(?:情緒|潛台詞|mood)/i;
      const repliesRe = /^(?:#+\s*)?(?:\*\*)?(?:2[\.、\)]|二、)\s*.*(?:建議回覆|語氣|replies)/i;
      const intelRe = /^(?:#+\s*)?(?:\*\*)?(?:3[\.、\)]|三、)\s*.*(?:新情報|檔案|萃取|補充|分類|intel|profile)/i;

      const hasSections = rawLines.some(
        (l) => moodRe.test(l) || repliesRe.test(l) || intelRe.test(l)
      );

      const profileSuggestions = {};
      const unmatchedIntel = [];
      const moodLines = [];
      const parsedReplies = [];
      let currentSection = hasSections ? 'unknown' : 'intel';

      rawLines.forEach((line) => {
        if (moodRe.test(line)) {
          currentSection = 'mood';
          return;
        }
        if (repliesRe.test(line)) {
          currentSection = 'replies';
          return;
        }
        if (intelRe.test(line)) {
          currentSection = 'intel';
          return;
        }

        const cleaned = line
          .replace(/^[\-\*•]+\s*/, '')
          .replace(/^\d+[\.、\)]\s*/, '')
          .trim();
        if (!cleaned || cleaned.length < 2) return;

        if (currentSection === 'mood') {
          moodLines.push(cleaned);
          return;
        }

        if (currentSection === 'replies') {
          const replyMatch = cleaned.match(/^(?:語氣[一二三\d]*[：:]\s*)?([^：:]{2,14})[：:]\s*(.+)$/);
          if (replyMatch) {
            parsedReplies.push({
              tone: replyMatch[1].replace(/\*\*/g, '').trim(),
              message: replyMatch[2].trim(),
              reason: ''
            });
          }
          return;
        }

        const inferred = inferProfileFieldFromContent(cleaned);
        if (inferred && inferred.fieldKey && inferred.value) {
          profileSuggestions[inferred.fieldKey] = mergeFieldText(
            profileSuggestions[inferred.fieldKey],
            inferred.value
          );
        } else if (cleaned.length >= 4) {
          unmatchedIntel.push({
            recordType: 'intel',
            hasDate: false,
            dateStr: '',
            content: cleaned
          });
        }
      });

      const hasProfileFields = Object.keys(profileSuggestions).length > 0;
      const moodText =
        moodLines.join('\n').trim() ||
        (hasProfileFields
          ? '已從貼上內容自動分類並填入對應的人物檔案欄位，可於下方確認或調整。'
          : (unmatchedIntel[0] && unmatchedIntel[0].content) || '');

      return normalizeAiResult({
        moodAndSubtext: moodText,
        replies: parsedReplies,
        extractedIntel: unmatchedIntel,
        profileSuggestions
      });
    }
  }

  global.CRM_LINE = {
    MAX_WIDTH,
    JPEG_QUALITY,
    SYSTEM_INSTRUCTION_RULES,
    DATE_EXTRACTION_RULES,
    PROFILE_SUGGESTION_KEYS,
    PROFILE_FIELD_LABELS,
    getLocalDateWithWeekday,
    resolveProfileFieldKey,
    inferProfileFieldFromContent,
    formatBytes,
    compressImageFile,
    buildAnalysisPrompt,
    analyzeWithGemini,
    parseManualAiResponse,
    normalizeAiResult
  };
})(window);
