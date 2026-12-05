(function (global) {
  'use strict';

  /* =========================================================================
   * あいことば（64文字ひらがな＋CRC-12） / 個人編集CSV保存・読込 /
   * カスタムステージ生成 / 第1段階静的バリデーション / 下書き管理
   * ========================================================================= */
  const Data = global.SujiyaData;
  const Engine = global.SujiyaEngine;

  const {
    MIN_HEADWAY,
    CROSS_MARGIN,
    TURNAROUND_MIN,
    SINGLE_EXCHANGE_MARGIN,
    MAX_DWELL_EXT,
    TYPE_RANK,
    STAGES,
    STAGE_ORDER,
    TRAIN_TYPE_META,
    makeLocalSegments,
    mkTrain
  } = Data;

  const {
    getCycle,
    formatShortMS,
    formatMMSS,
    getTrainDir
  } = Engine;

  const DRAFTS_STORAGE_KEY = 'sujiya_custom_drafts_v1';
  const MAX_DRAFTS = 5;
  const FORMAT_VERSION = 1;

  // 視認性の高い清音＋濁音・半濁音・拗音 64文字 (6bit/文字)
  const HIRAGANA_CHARS =
    'あいうえおかくけこしすせそたちつ' +
    'てとなにのはひふへほまみむもやゆ' +
    'よらりわんがぎぐげござじずぜぞだ' +
    'でどばびぶべぼぱぴぷぺぽゃゅょっ';

  const CHAR_TO_IDX = {};
  for (let i = 0; i < HIRAGANA_CHARS.length; i++) {
    CHAR_TO_IDX[HIRAGANA_CHARS[i]] = i;
  }

  // 定型タイトル 32語 × 32語 (各5bit)
  const TITLE_PRE = [
    'あさの', 'ひるの', 'ゆうの', 'よるの', 'どようの', 'きゅうじつ', 'じごくの', 'きせきの',
    'たんせん', 'ふくせん', 'きしゃの', 'きゅうこう', 'かそう', 'てんさい', 'まちがい', 'しんじゅく',
    'とかいの', 'いなかの', 'やまごえ', 'うみぞい', 'あらしの', 'かいてき', '過密な', 'のんびり',
    'かもつの', 'しはつの', 'しゅうでん', 'ごちゃまぜ', 'うんよう', 'きょうふの', 'おうごんの', 'でんせつの'
  ];

  const TITLE_POST = [
    'らっしゅ', 'だいや', 'かんせん', 'しせん', 'おいかぜ', 'すれちがい', 'たいひせん', 'うんよう',
    'とっきゅう', 'かもつ', 'ぱずる', 'たいけつ', 'れんけつ', 'おりかえし', 'こうさてん', 'ききいっぱつ',
    'さいこうそく', 'じこくひょう', 'たいさく', 'ちょうせん', 'とっきゅうだいや', 'すーぱーせん', 'ちほうせん', 'だいとうし',
    'つうきんせん', 'てっこつ', 'しゃりょう基地', 'ろせんず', 'へいめんこうさ', 'なかせん', 'めいきゅう', 'ふぃなーれ'
  ];

  const CYCLE_CHOICES = [40, 60, 120]; // idx: 0=20分, 1=30分, 2=60分
  const EQUIP_CODES = ['none', 'pass', 'freight', 'shared']; // 0..3
  const TRAIN_TYPES_CODE = ['local', 'semi', 'express', 'rapid', 'freight']; // 0..4

  /* ==================== ビット配列 & CRC-12 ==================== */
  class BitWriter {
    constructor() {
      this.bits = [];
    }
    write(val, width) {
      const v = Math.max(0, Math.floor(Number(val) || 0));
      for (let i = width - 1; i >= 0; i--) {
        this.bits.push((v >>> i) & 1);
      }
    }
    padTo6() {
      while (this.bits.length % 6 !== 0) {
        this.bits.push(0);
      }
    }
  }

  class BitReader {
    constructor(bits) {
      this.bits = bits;
      this.pos = 0;
    }
    remaining() {
      return this.bits.length - this.pos;
    }
    read(width) {
      if (this.pos + width > this.bits.length) {
        throw new Error('BIT_UNDERFLOW');
      }
      let v = 0;
      for (let i = 0; i < width; i++) {
        v = (v << 1) | (this.bits[this.pos++] & 1);
      }
      return v;
    }
  }

  function computeCRC12(bits) {
    // 多項式 x^12 + x^11 + x^3 + x^2 + x + 1 (0x80F)
    let crc = 0xFFF;
    for (let i = 0; i < bits.length; i++) {
      const msb = (crc >>> 11) & 1;
      crc = ((crc << 1) | (bits[i] & 1)) & 0xFFF;
      if (msb) crc ^= 0x80F;
    }
    for (let i = 0; i < 12; i++) {
      const msb = (crc >>> 11) & 1;
      crc = (crc << 1) & 0xFFF;
      if (msb) crc ^= 0x80F;
    }
    return crc & 0xFFF;
  }

  function formatPassphrase(rawChars) {
    const blocks = [];
    for (let i = 0; i < rawChars.length; i += 4) {
      blocks.push(rawChars.slice(i, i + 4));
    }
    const lines = [];
    for (let i = 0; i < blocks.length; i += 4) {
      lines.push(blocks.slice(i, i + 4).join('\u3000'));
    }
    return lines.join('\n');
  }

  function normalizePassphraseInput(text) {
    // 空白（半角・全角）・改行・区切り記号のみを除去（ひらがなの誤入力文字は残してエラー検出させる）
    return String(text || '')
      .replace(/[\s\u3000\-_/・,.、。「」【】\[\]()（）]/g, '')
      .trim();
  }

  /* ==================== デフォルト下書き・変換ヘルパー ==================== */
  function createBlankDraft() {
    return {
      draftId: 'draft_' + Date.now(),
      updatedAt: Date.now(),
      titlePreIdx: 0,
      titlePostIdx: 1,
      memo: '',
      cycle: 60,
      bidirectional: false,
      hasBranch: false,
      branchFrom: 3,
      crossFlags: 0,
      stations: [
        { idx: 0, name: 'A', equip: 'none', singleNext: false },
        { idx: 1, name: 'B', equip: 'none', singleNext: false },
        { idx: 2, name: 'C', equip: 'none', singleNext: false },
        { idx: 3, name: 'D', equip: 'pass', singleNext: false },
        { idx: 4, name: 'E', equip: 'none', singleNext: false },
        { idx: 5, name: 'F', equip: 'none', singleNext: false },
        { idx: 6, name: 'G', equip: 'none', singleNext: false }
      ],
      trains: [
        { id: 'L1', type: 'local',   dir: 'down', depA: 0,  locked: false, routeMode: 0, endStation: 6, dwells: { 3: 0 } },
        { id: 'L2', type: 'local',   dir: 'down', depA: 30, locked: false, routeMode: 0, endStation: 6, dwells: { 3: 0 } },
        { id: 'E1', type: 'express', dir: 'down', depA: 10, locked: false, routeMode: 0, endStation: 6, dwells: { 3: 0 } }
      ],
      goals: {
        maxLocalWait: 36,
        maxExpressWait: 0,
        maxDuration: 0,
        maxFleet: 0,
        minTransfers: 0
      },
      isVerified: false,
      authorStar: 0
    };
  }

  function cloneDraft(d) {
    return {
      ...d,
      stations: d.stations.map(s => ({ ...s })),
      trains: d.trains.map(t => ({ ...t, dwells: { ...(t.dwells || {}) } })),
      goals: { ...d.goals }
    };
  }

  function cloneStageToDraft(stageId) {
    const st = STAGES[stageId];
    if (!st) return createBlankDraft();
    const mainCount = st.hasBranch ? (st.mainStationCount || st.branchStartIdx || 7) : st.stations.length;
    const clampedMain = Math.max(5, Math.min(11, mainCount));
    const stations = [];
    for (let i = 0; i < clampedMain; i++) {
      let equip = 'none';
      if (st.freightOnlySidings && st.freightOnlySidings.includes(i)) {
        equip = 'freight';
      } else if (st.stationTypes && st.stationTypes[i] === 'sharedSiding') {
        equip = 'shared';
      } else if (st.sidingStations && st.sidingStations.includes(i)) {
        equip = 'pass';
      }
      const singleNext = !!(st.trackTypes && st.trackTypes[i] === 'single');
      stations.push({
        idx: i,
        name: st.stations[i] || String.fromCharCode(65 + i),
        equip,
        singleNext
      });
    }

    let crossFlags = 0;
    if (st.crossPoints) {
      if (st.crossPoints.some(c => c.kind === 'terminal')) crossFlags |= 1;
      if (st.crossPoints.some(c => c.kind === 'branch')) crossFlags |= 2;
    }

    const brFrom = Math.max(1, Math.min(clampedMain - 2, st.branchFrom ?? 3));
    const trains = st.initialTrains.slice(0, 10).map(tr => {
      const dir = getTrainDir(tr);
      const isBr = st.hasBranch && tr.route.some(r => r >= mainCount);
      const lastS = tr.route[tr.route.length - 1];
      const firstS = tr.route[0];
      let routeMode = 0;
      let endStation = clampedMain - 1;
      if (isBr) {
        routeMode = 2;
      } else {
        const stopTerminal = dir === 'up' ? firstS : lastS;
        if (stopTerminal > 0 && stopTerminal < clampedMain - 1) {
          routeMode = 1;
          endStation = stopTerminal;
        }
      }
      const cleanDwells = {};
      for (const [k, v] of Object.entries(tr.dwells || {})) {
        const idx = Number(k);
        if (idx < clampedMain) cleanDwells[idx] = Number(v) || 0;
      }
      return {
        id: tr.id,
        type: tr.type,
        dir,
        depA: tr.depA,
        locked: !!tr.locked,
        routeMode,
        endStation,
        dwells: cleanDwells
      };
    });

    const localWc = (st.waitConditions || []).find(w => w.types && w.types.includes('local'));
    const expWc = (st.waitConditions || []).find(w => w.types && (w.types.includes('express') || w.types.includes('semi')));
    const usedTypeSet = new Set(trains.map(t => t.type));
    const customDurType = usedTypeSet.has('freight') ? 'freight' : (usedTypeSet.has('local') ? 'local' : (trains[0] ? trains[0].type : 'local'));
    const durWc = (st.durationConditions || []).find(d => !d.star3Only && (!d.types || d.types.includes(customDurType)));

    const cyc = getCycle(st);
    const draft = {
      draftId: 'draft_' + Date.now(),
      updatedAt: Date.now(),
      titlePreIdx: 2,
      titlePostIdx: 10,
      memo: `${st.title} をベースに作成`,
      cycle: cyc,
      bidirectional: !!st.bidirectional,
      hasBranch: !!st.hasBranch,
      branchFrom: brFrom,
      crossFlags,
      stations,
      trains,
      goals: {
        maxLocalWait: localWc ? Math.min(127, localWc.maxClear) : 0,
        maxExpressWait: expWc ? Math.min(127, expWc.maxClear) : 0,
        maxDuration: durWc ? Math.min(127, durWc.maxClear) : 0,
        maxFleet: st.fleetRule ? Math.min(15, st.fleetRule.maxClear) : 0,
        minTransfers: st.transferRule ? Math.min(7, st.transferRule.minCount) : 0
      },
      isVerified: false,
      authorStar: 0
    };

    // 複製先（全停車駅一律評価・均一種別停車パターン）で数学的に達成不能な目標を安全側へ補正
    const sidingSet = new Set();
    const freightOnlySet = new Set();
    stations.forEach((s, idx) => {
      if (s.equip === 'pass' || s.equip === 'shared') sidingSet.add(idx);
      else if (s.equip === 'freight') { sidingSet.add(idx); freightOnlySet.add(idx); }
    });
    const geos = trains.map(tr => ({
      tr,
      geo: buildTrainRouteAndGeometry(tr, stations.length, draft.hasBranch, brFrom, sidingSet, freightOnlySet)
    }));

    const worstLocal = findWorstWaitViolation(draft, geos, ['local'], draft.goals.maxLocalWait);
    if (worstLocal) {
      const safe = Math.min(127, cyc, Math.ceil(worstLocal.theoreticalMin) + 4);
      draft.goals.maxLocalWait = safe >= worstLocal.theoreticalMin ? safe : 0;
    }
    const worstExp = findWorstWaitViolation(draft, geos, ['semi', 'express', 'rapid'], draft.goals.maxExpressWait);
    if (worstExp) {
      const safe = Math.min(127, cyc, Math.ceil(worstExp.theoreticalMin) + 4);
      draft.goals.maxExpressWait = safe >= worstExp.theoreticalMin ? safe : 0;
    }
    if (draft.goals.maxDuration > 0) {
      let maxMinDur = 0;
      for (const { tr, geo } of geos) {
        if (tr.type === customDurType) {
          maxMinDur = Math.max(maxMinDur, calcMinDuration(tr, geo));
        }
      }
      if (maxMinDur > draft.goals.maxDuration) {
        draft.goals.maxDuration = Math.min(127, maxMinDur + 4);
      }
    }
    if (draft.bidirectional && draft.goals.maxFleet > 0) {
      const sumRun = geos.reduce((acc, g) => acc + calcMinDuration(g.tr, g.geo), 0);
      const minFleet = Math.ceil((sumRun + geos.length * TURNAROUND_MIN) / cyc);
      if (minFleet > draft.goals.maxFleet) {
        draft.goals.maxFleet = Math.min(15, minFleet);
      }
    }

    return draft;
  }

  function getDraftTitle(draft) {
    const pre = TITLE_PRE[draft.titlePreIdx] || TITLE_PRE[0];
    const post = TITLE_POST[draft.titlePostIdx] || TITLE_POST[0];
    return `${pre}${post}`;
  }

  /* ==================== 列車ルート・速度モデル生成 & カスタムステージ構築 ==================== */
  const COLOR_CYCLES = {
    local:   [['#2563eb', '#dbeafe'], ['#0284c7', '#e0f2fe'], ['#0ea5e9', '#e0f2fe'], ['#0d9488', '#ccfbf1'], ['#0369a1', '#bae6fd']],
    semi:    [['#059669', '#d1fae5'], ['#16a34a', '#dcfce7'], ['#10b981', '#d1fae5']],
    express: [['#dc2626', '#fee2e2'], ['#b91c1c', '#fecaca'], ['#ea580c', '#ffedd5'], ['#c2410c', '#fed7aa'], ['#ef4444', '#fee2e2']],
    rapid:   [['#9333ea', '#f3e8ff'], ['#7e22ce', '#f3e8ff']],
    freight: [['#78350f', '#fef3c7'], ['#92400e', '#fde68a'], ['#b45309', '#fef3c7']]
  };

  function buildTrainRouteAndGeometry(tr, mainCount, hasBranch, branchFrom, sidingSet, freightOnlySet) {
    const dir = tr.dir === 'up' ? 'up' : 'down';
    const isBr = hasBranch && tr.routeMode === 2;
    let route = [];
    if (isBr) {
      route = [];
      for (let i = 0; i <= branchFrom; i++) route.push(i);
      route.push(mainCount, mainCount + 1, mainCount + 2);
    } else if (tr.routeMode === 1) {
      const endS = Math.max(2, Math.min(mainCount - 2, Number(tr.endStation) || (mainCount - 2)));
      for (let i = 0; i <= endS; i++) route.push(i);
    } else {
      for (let i = 0; i < mainCount; i++) route.push(i);
    }
    if (dir === 'up') route = [...route].reverse();

    const first = route[0];
    const last = route[route.length - 1];
    let stops = [...route];
    let segments = [];

    if (tr.type === 'local') {
      stops = [...route];
      segments = makeLocalSegments(route, 4);
    } else if (tr.type === 'freight') {
      stops = [first, last];
      segments = makeLocalSegments(route, 6);
    } else if (tr.type === 'rapid') {
      stops = [first];
      if (isBr && first !== branchFrom && last !== branchFrom) stops.push(branchFrom);
      stops.push(last);
      for (let k = 0; k < stops.length - 1; k++) {
        const uIdx = route.indexOf(stops[k]);
        const vIdx = route.indexOf(stops[k + 1]);
        const hops = Math.abs(vIdx - uIdx);
        segments.push({ from: stops[k], to: stops[k + 1], run: Math.max(2, hops * 2) });
      }
    } else if (tr.type === 'express') {
      stops = [first];
      for (let i = 1; i < route.length - 1; i++) {
        const s = route[i];
        if ((isBr && s === branchFrom) || (sidingSet.has(s) && !freightOnlySet.has(s))) {
          stops.push(s);
        }
      }
      stops.push(last);
      for (let k = 0; k < stops.length - 1; k++) {
        const uIdx = route.indexOf(stops[k]);
        const vIdx = route.indexOf(stops[k + 1]);
        const hops = Math.abs(vIdx - uIdx);
        segments.push({ from: stops[k], to: stops[k + 1], run: hops === 1 ? 3 : Math.max(3, Math.ceil(hops * 2.5)) });
      }
    } else {
      // semi
      stops = [first];
      for (let i = 1; i < route.length - 1; i++) {
        const s = route[i];
        if ((isBr && s === branchFrom) || (sidingSet.has(s) && !freightOnlySet.has(s)) || (i % 2 === 0 && i !== route.length - 2)) {
          stops.push(s);
        }
      }
      stops.push(last);
      for (let k = 0; k < stops.length - 1; k++) {
        const uIdx = route.indexOf(stops[k]);
        const vIdx = route.indexOf(stops[k + 1]);
        const hops = Math.abs(vIdx - uIdx);
        segments.push({ from: stops[k], to: stops[k + 1], run: hops === 1 ? 4 : hops * 3 });
      }
    }

    return { dir, route, stops, segments, isBr, endLabelStation: dir === 'up' ? first : last };
  }

  /**
   * 作問下書きまたはデコード済み設定からプレイ用 Stage オブジェクトを生成
   * resetPositions=true の場合はあいことば共有用に固定以外の発車時刻・待避をリセット
   */
  function buildStageFromCustomConfig(draft, { resetPositions = false, isPassphrasePlay = false } = {}) {
    const mainCount = Math.max(5, Math.min(11, draft.stations.length));
    const hasBranch = !!draft.hasBranch;
    const branchFrom = hasBranch ? Math.max(1, Math.min(mainCount - 2, Number(draft.branchFrom) || 3)) : null;

    const stations = [];
    const sidingStations = [];
    const freightOnlySidings = [];
    const trackTypes = [];
    const stationTypes = [];

    for (let i = 0; i < mainCount; i++) {
      const stCfg = draft.stations[i] || { name: String.fromCharCode(65 + i), equip: 'none', singleNext: false };
      stations.push(stCfg.name || String.fromCharCode(65 + i));
      if (stCfg.equip === 'pass') sidingStations.push(i);
      else if (stCfg.equip === 'freight') { sidingStations.push(i); freightOnlySidings.push(i); }
      else if (stCfg.equip === 'shared') sidingStations.push(i);

      if (i < mainCount - 1) {
        trackTypes.push(draft.bidirectional && stCfg.singleNext ? 'single' : 'double');
      }
    }

    if (hasBranch) {
      stations.push('X', 'Y', 'Z');
    }

    if (draft.bidirectional) {
      for (let i = 0; i < mainCount; i++) {
        const stCfg = draft.stations[i] || { equip: 'none' };
        const leftDouble = trackTypes[i - 1] === 'double';
        const rightDouble = trackTypes[i] === 'double';
        const touchesSingle = !leftDouble || !rightDouble;
        if (i === 0 || i === mainCount - 1) {
          stationTypes.push('terminal');
        } else if (stCfg.equip === 'shared') {
          stationTypes.push('sharedSiding');
        } else if (stCfg.equip === 'pass' || stCfg.equip === 'freight') {
          stationTypes.push(touchesSingle ? 'exchange' : 'double');
        } else {
          stationTypes.push((leftDouble && rightDouble) ? 'double' : 'plain');
        }
      }
      if (hasBranch) {
        stationTypes.push('double', 'double', 'terminal');
      }
    }

    const sidingSet = new Set(sidingStations);
    const freightOnlySet = new Set(freightOnlySidings);
    const typeCounts = {};
    const cyc = Number(draft.cycle) || 60;

    const initialTrains = draft.trains.map((tr, i) => {
      const geo = buildTrainRouteAndGeometry(tr, mainCount, hasBranch, branchFrom, sidingSet, freightOnlySet);
      const tCount = (typeCounts[tr.type] || 0);
      typeCounts[tr.type] = tCount + 1;
      const paletteCycle = COLOR_CYCLES[tr.type] || COLOR_CYCLES.local;
      const [col, lgt] = paletteCycle[tCount % paletteCycle.length];

      const dwells = {};
      if (!resetPositions && tr.dwells) {
        for (const s of sidingStations) {
          const rIdx = geo.route.indexOf(s);
          const canSide = !tr.locked && rIdx > 0 && rIdx < geo.route.length - 1
            && (tr.type === 'freight' || (!freightOnlySet.has(s) && geo.stops.includes(s)));
          if (canSide && tr.dwells[s]) dwells[s] = Number(tr.dwells[s]) || 0;
        }
      } else {
        for (const s of sidingStations) dwells[s] = 0;
      }

      const depA = resetPositions
        ? (tr.locked ? tr.depA : Math.floor((cyc / Math.max(1, draft.trains.length)) * i))
        : (Number(tr.depA) || 0);

      let badge = '';
      if (geo.isBr) badge = '支線';
      else if (tr.routeMode === 1) {
        badge = geo.dir === 'up'
          ? `${stations[geo.endLabelStation]}発`
          : `${stations[geo.endLabelStation]}止`;
      }

      const originName = stations[geo.route[0]];
      const destName = stations[geo.route[geo.route.length - 1]];
      const metaLabel = (TRAIN_TYPE_META[tr.type] && TRAIN_TYPE_META[tr.type].label) || tr.type;

      return mkTrain({
        id: tr.id,
        type: tr.type,
        dir: geo.dir,
        depA,
        route: geo.route,
        stops: geo.stops,
        segments: geo.segments,
        dwells,
        locked: !!tr.locked,
        badge,
        colorOverride: col,
        lightOverride: lgt,
        lockedDesc: tr.locked ? `${metaLabel} ${tr.id}：${originName}発 ${formatMMSS(depA)} → ${destName}着` : ''
      });
    });

    const usedTypes = Array.from(new Set(initialTrains.map(t => t.type)));
    const stopSetByType = {};
    for (const t of initialTrains) {
      if (!stopSetByType[t.type]) stopSetByType[t.type] = new Set();
      for (const s of t.stops) stopSetByType[t.type].add(s);
    }

    const waitConditions = [];
    const goals = draft.goals || {};
    if (goals.maxLocalWait > 0 && stopSetByType.local) {
      const locStations = Array.from(stopSetByType.local).sort((a, b) => a - b);
      if (locStations.length > 0) {
        waitConditions.push({
          id: 'custom_local_wait',
          label: '各停最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: locStations,
          maxClear: goals.maxLocalWait,
          maxStar3: goals.maxLocalWait
        });
      }
    }

    const prioTypes = ['semi', 'express', 'rapid'].filter(tp => stopSetByType[tp]);
    if (goals.maxExpressWait > 0 && prioTypes.length > 0) {
      const prioStations = [];
      for (let s = 0; s < mainCount; s++) {
        if (prioTypes.some(tp => stopSetByType[tp].has(s))) prioStations.push(s);
      }
      if (prioStations.length > 0) {
        waitConditions.push({
          id: 'custom_prio_wait',
          label: '優等最大待ち',
          shortLabel: '優等',
          types: prioTypes,
          stations: prioStations,
          maxClear: goals.maxExpressWait,
          maxStar3: goals.maxExpressWait
        });
      }
    }

    const durationConditions = [];
    if (goals.maxDuration > 0) {
      const durType = usedTypes.includes('freight') ? 'freight' : (usedTypes.includes('local') ? 'local' : usedTypes[0]);
      const durLabel = durType === 'freight' ? '貨物所要' : '所要上限';
      durationConditions.push({
        id: 'custom_dur',
        label: durLabel,
        shortLabel: durLabel,
        types: [durType],
        maxClear: goals.maxDuration,
        maxStar3: goals.maxDuration,
        star3Only: false
      });
    }

    const crossPoints = [];
    if (draft.bidirectional) {
      if (draft.crossFlags & 1) {
        crossPoints.push({ stationIdx: mainCount - 1, kind: 'terminal', margin: CROSS_MARGIN });
      }
      if ((draft.crossFlags & 2) && hasBranch) {
        crossPoints.push({ stationIdx: branchFrom, kind: 'branch', margin: CROSS_MARGIN });
      }
    }

    let fleetRule = null;
    if (draft.bidirectional && goals.maxFleet > 0) {
      const termSet = new Set([0, mainCount - 1]);
      if (hasBranch) termSet.add(mainCount + 2);
      for (const tr of initialTrains) {
        termSet.add(tr.route[0]);
        termSet.add(tr.route[tr.route.length - 1]);
      }
      const terminals = Array.from(termSet).sort((a, b) => a - b);
      fleetRule = {
        terminals,
        minTurnaround: TURNAROUND_MIN,
        maxClear: goals.maxFleet,
        maxStar3: goals.maxFleet
      };
    }

    let transferRule = null;
    const passengerSidingStations = sidingStations.filter(s => !freightOnlySet.has(s));
    if (goals.minTransfers > 0 && passengerSidingStations.length > 0) {
      transferRule = {
        stations: passengerSidingStations,
        minCount: goals.minTransfers,
        label: `待避駅での緩急接続（${goals.minTransfers}回以上）`
      };
    }

    const title = getDraftTitle(draft);
    const hasSingle = draft.bidirectional && trackTypes.some(t => t === 'single');
    const captionParts = [
      `${Math.round(cyc / 2)}分周期`,
      `${stations[0]}〜${stations[mainCount - 1]}${hasBranch ? '＋支線X〜Z' : ''}`,
      draft.bidirectional ? (hasSingle ? '上下単複' : '上下複線') : '片方向',
      `${initialTrains.length}本`
    ];

    return {
      id: isPassphrasePlay ? 'custom_shared' : 'custom_test',
      isCustom: true,
      isPassphrasePlay,
      authorStar: draft.authorStar || 0,
      category: 'custom',
      cycle: cyc,
      bidirectional: !!draft.bidirectional,
      tabLabel: title,
      title,
      nextStageId: null,
      nextLabel: '',
      caption: `${title}：${captionParts.join(' / ')}`,
      stations,
      hasBranch,
      mainStationCount: mainCount,
      branchStartIdx: hasBranch ? mainCount : undefined,
      branchFrom,
      sidingStations,
      freightOnlySidings,
      trackTypes: draft.bidirectional ? trackTypes : undefined,
      stationTypes: draft.bidirectional ? stationTypes : undefined,
      crossPoints: crossPoints.length > 0 ? crossPoints : undefined,
      fleetRule,
      transferRule,
      highlightStations: Array.from(new Set([0, mainCount - 1, ...sidingStations])).sort((a, b) => a - b),
      types: usedTypes,
      waitConditions,
      durationConditions,
      initialTrains,
      hints: [
        {
          title: isPassphrasePlay ? '作者認証済みオリジナル問題' : 'テストプレイ（作者認証）',
          body: draft.memo ? draft.memo : '安全違反ゼロかつすべての条件を達成してクリアを目指しましょう！'
        }
      ]
    };
  }

  /* ==================== 第1段階：静的バリデーション ==================== */
  function validateCustomDraft(draft) {
    const errors = [];
    const mainCount = draft.stations.length;
    const cyc = Number(draft.cycle) || 60;
    const hasBranch = !!draft.hasBranch;
    const branchFrom = hasBranch ? Number(draft.branchFrom) : null;

    if (mainCount < 5 || mainCount > 11) {
      errors.push('駅数は5〜11駅の範囲で設定してください。');
    }
    if (hasBranch && (branchFrom < 1 || branchFrom > mainCount - 2)) {
      errors.push('支線の分岐駅は起点・終点を除く中間駅を選んでください。');
    }
    if (!draft.trains || draft.trains.length === 0) {
      errors.push('少なくとも1本以上の列車を追加してください。');
      return { ok: false, errors };
    }

    const sidingStations = [];
    const freightOnlySidings = [];
    for (let i = 0; i < mainCount; i++) {
      const eq = draft.stations[i].equip;
      if (eq === 'pass' || eq === 'shared') sidingStations.push(i);
      else if (eq === 'freight') { sidingStations.push(i); freightOnlySidings.push(i); }
    }
    const sidingSet = new Set(sidingStations);
    const freightOnlySet = new Set(freightOnlySidings);

    const geometries = draft.trains.map(tr => ({
      tr,
      geo: buildTrainRouteAndGeometry(tr, mainCount, hasBranch, branchFrom, sidingSet, freightOnlySet)
    }));

    // 1. 物理的パンク検知：同方向・同一物理エッジ上の列車本数 M に対し M * MIN_HEADWAY > cycle
    const edgeCounts = new Map();
    for (const { tr, geo } of geometries) {
      const r = geo.route;
      for (let i = 0; i < r.length - 1; i++) {
        const key = `${geo.dir}:${r[i]}-${r[i + 1]}`;
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
      }
    }
    let maxDensity = 0;
    for (const [key, m] of edgeCounts.entries()) {
      if (m > maxDensity) maxDensity = m;
      if (m * MIN_HEADWAY > cyc) {
        errors.push(`物理的パンク：区間(${key})の同方向${m}本 × 続行時隔2:00 がサイクル長(${formatShortMS(cyc)})を超えています。`);
        break;
      }
    }

    // 列車1本あたりの理論最速所要時間（走行 + 中間停車各1マス、貨物は停車0）
    // (calcMinDuration & findWorstWaitViolation は共通ヘルパーへ集約)

    // 2. 理論所要時間の矛盾：D_min > D_max
    const goals = draft.goals || {};
    if (goals.maxDuration > 0) {
      const usedTypes = Array.from(new Set(draft.trains.map(t => t.type)));
      const durType = usedTypes.includes('freight') ? 'freight' : (usedTypes.includes('local') ? 'local' : usedTypes[0]);
      for (const { tr, geo } of geometries) {
        if (tr.type !== durType) continue;
        const dMin = calcMinDuration(tr, geo);
        if (dMin > goals.maxDuration) {
          errors.push(`所要時間矛盾：${tr.id}の最速所要(${formatShortMS(dMin)})が上限(${formatShortMS(goals.maxDuration)})を超えています。`);
          break;
        }
      }
    }

    // 3. 待避不能チェック：同方向の共有区間上で速度差のある2列車が存在し、追い越し不可避なのに待避駅0箇所
    if (sidingStations.length === 0) {
      const calcSharedDuration = (tr, geo, startSt, endSt) => {
        const sch = Engine.computeSchedule({
          ...tr,
          depA: 0,
          route: geo.route,
          stops: geo.stops,
          segments: geo.segments,
          dwells: {}
        }, { stations: draft.stations.map(s => s.name), sidingStations: [], freightOnlySidings: [] }, 0);
        if (sch.dep[startSt] === undefined || sch.arr[endSt] === undefined) return null;
        return sch.arr[endSt] - sch.dep[startSt];
      };

      let foundOvertakeTrap = false;
      for (const dir of ['down', 'up']) {
        if (foundOvertakeTrap) break;
        const dirGeos = geometries.filter(g => g.geo.dir === dir);
        if (dirGeos.length < 2) continue;

        for (let i = 0; i < dirGeos.length && !foundOvertakeTrap; i++) {
          for (let j = i + 1; j < dirGeos.length && !foundOvertakeTrap; j++) {
            const gA = dirGeos[i];
            const gB = dirGeos[j];
            const setB = new Set(gB.geo.route);
            const shared = gA.geo.route.filter(s => setB.has(s));
            if (shared.length < 3) continue;
            const stStart = shared[0];
            const stEnd = shared[shared.length - 1];
            const durA = calcSharedDuration(gA.tr, gA.geo, stStart, stEnd);
            const durB = calcSharedDuration(gB.tr, gB.geo, stStart, stEnd);
            if (durA === null || durB === null) continue;
            const speedDiff = Math.abs(durA - durB);
            if (speedDiff > 1e-6) {
              const sharedEdgeUsers = dirGeos.filter(g => g.geo.route.includes(stStart) && g.geo.route.includes(stEnd)).length;
              if (speedDiff + sharedEdgeUsers * MIN_HEADWAY > cyc + 1e-6) {
                errors.push('待避不能：共有区間上で速度差のある列車が追い越し不可避ですが、待避可能駅が0箇所です（Step 2で待避駅を設定してください）。');
                foundOvertakeTrap = true;
              }
            }
          }
        }
      }
    }

    // 3b. 単線区間の双方向容量チェック：単線区間を通過する全列車の占有時間合計がサイクル長を超過
    if (draft.bidirectional) {
      for (let i = 0; i < mainCount - 1; i++) {
        if (!draft.stations[i].singleNext) continue;
        const ekDn = `${i}-${i + 1}`;
        const ekUp = `${i + 1}-${i}`;
        let totalOcc = 0;
        let dnCnt = 0;
        let upCnt = 0;
        for (const { tr, geo } of geometries) {
          const sch = Engine.computeSchedule({
            ...tr,
            depA: 0,
            route: geo.route,
            stops: geo.stops,
            segments: geo.segments,
            dwells: {}
          }, { stations: draft.stations.map(s => s.name), sidingStations, freightOnlySidings }, 0);
          const e = sch.edges[ekDn] || sch.edges[ekUp];
          if (e) {
            totalOcc += (e.arrV - e.depU) + SINGLE_EXCHANGE_MARGIN;
            if (geo.dir === 'up') upCnt++;
            else dnCnt++;
          }
        }
        if (dnCnt > 0 && upCnt > 0 && totalOcc > cyc + 1e-6) {
          const sA = draft.stations[i].name;
          const sB = draft.stations[i + 1].name;
          errors.push(`単線容量パンク：単線区間(${sA}〜${sB})の上下合計占有時間(${formatShortMS(Math.ceil(totalOcc))})がサイクル長(${formatShortMS(cyc)})を超えています。`);
          break;
        }
      }
    }

    // 4. 運用（編成数）の整合性
    if (draft.bidirectional && goals.maxFleet > 0) {
      const termSet = new Set([0, mainCount - 1]);
      if (hasBranch) termSet.add(mainCount + 2);
      for (const g of geometries) {
        termSet.add(g.geo.route[0]);
        termSet.add(g.geo.route[g.geo.route.length - 1]);
      }
      for (const term of termSet) {
        const arrCount = geometries.filter(g => g.geo.route[g.geo.route.length - 1] === term).length;
        const depCount = geometries.filter(g => g.geo.route[0] === term).length;
        if (arrCount !== depCount) {
          const tName = draft.stations[term] ? draft.stations[term].name : (term === mainCount + 2 ? 'Z' : String(term));
          errors.push(`運用不整合：終端駅(${tName})の到着(${arrCount}本)と発車(${depCount}本)の本数が一致していません。`);
        }
      }
      const sumRun = geometries.reduce((acc, g) => acc + calcMinDuration(g.tr, g.geo), 0);
      const minFleet = Math.ceil((sumRun + geometries.length * TURNAROUND_MIN) / cyc);
      if (minFleet > goals.maxFleet) {
        errors.push(`運用不足：理論最小編成数(${minFleet}編成)が上限設定(${goals.maxFleet}編成)を超えています。`);
      }
    }

    // 5. 待ち時間上限の数学的達成可能性チェック（各駅の該当本数 K に対し cycle / K <= maxWait 必須）
    const checkWaitLowerBound = (label, targetTypes, maxWait) => {
      const w = findWorstWaitViolation(draft, geometries, targetTypes, maxWait);
      if (w) {
        const stName = w.s < mainCount ? draft.stations[w.s].name : ['X', 'Y', 'Z'][w.s - mainCount];
        const dirTxt = draft.bidirectional ? `(${w.d === 'up' ? '上り' : '下り'})` : '';
        errors.push(`待ち時間矛盾：${label}${dirTxt}は${stName}駅が${w.cnt}本のみのため理論最小待ちが${formatShortMS(Math.ceil(w.theoreticalMin))}となり、上限(${formatShortMS(maxWait)})を達成できません。`);
      }
    };
    checkWaitLowerBound('各停最大待ち', ['local'], goals.maxLocalWait);
    checkWaitLowerBound('優等最大待ち', ['semi', 'express', 'rapid'], goals.maxExpressWait);

    // 6. 緩急接続目標の達成可能性チェック
    if (goals.minTransfers > 0) {
      const passengerSidingStations = sidingStations.filter(s => !freightOnlySet.has(s));
      if (passengerSidingStations.length === 0) {
        errors.push('緩急接続矛盾：緩急接続の必要回数が設定されていますが、旅客が停車できる待避駅（待／中）が0箇所です。');
      } else {
        let possiblePairs = 0;
        for (const s of passengerSidingStations) {
          for (const subG of geometries) {
            if (subG.tr.type === 'freight') continue;
            if (!subG.geo.stops.includes(s) || s === subG.geo.route[0]) continue;
            for (const supG of geometries) {
              if (supG.tr.type === 'freight') continue;
              if (supG.geo.dir !== subG.geo.dir) continue;
              if ((TYPE_RANK[supG.tr.type] || 0) <= (TYPE_RANK[subG.tr.type] || 0)) continue;
              if (!supG.geo.stops.includes(s) || s === supG.geo.route[supG.geo.route.length - 1]) continue;
              possiblePairs++;
            }
          }
        }
        if (possiblePairs < goals.minTransfers) {
          errors.push(`緩急接続矛盾：設定された列車構成で成立可能な緩急接続の組み合わせが最大${possiblePairs}回のため、目標(${goals.minTransfers}回以上)を達成できません。`);
        }
      }
    }

    return { ok: errors.length === 0, errors };
  }

  /**
   * 列車1本あたりの理論最速所要時間（走行 + 中間停車各1マス、貨物は停車0）
   */
  function calcMinDuration(tr, geo) {
    const runSum = geo.segments.reduce((acc, s) => acc + s.run, 0);
    if (tr.type === 'freight') return runSum;
    const first = geo.route[0];
    const last = geo.route[geo.route.length - 1];
    const interStops = geo.stops.filter(s => s !== first && s !== last).length;
    return runSum + interStops;
  }

  /**
   * 各停車駅における理論最小待ち時間違反（cycle / 本数 > 上限）の最悪ケースを検出
   */
  function findWorstWaitViolation(draft, geometries, targetTypes, maxWait) {
    if (!maxWait || maxWait <= 0) return null;
    const cyc = Number(draft.cycle) || 60;
    const mainCount = draft.stations.length;
    const hasBranch = !!draft.hasBranch;
    const totalStCount = mainCount + (hasBranch ? 3 : 0);
    const lineEndpoints = new Set([0, mainCount - 1, totalStCount - 1]);
    const dirs = draft.bidirectional ? ['down', 'up'] : ['down'];
    const stSet = new Set();
    for (const { tr, geo } of geometries) {
      if (!targetTypes.includes(tr.type)) continue;
      for (const s of geo.stops) {
        if (targetTypes.includes('local') || s < mainCount) stSet.add(s);
      }
    }
    let worst = null;
    for (const s of Array.from(stSet).sort((a, b) => a - b)) {
      for (const d of dirs) {
        let cnt = 0;
        for (const { tr, geo } of geometries) {
          if (draft.bidirectional && geo.dir !== d) continue;
          if (!targetTypes.includes(tr.type)) continue;
          if (!geo.stops.includes(s)) continue;
          const isTerm = s === geo.route[geo.route.length - 1];
          if (isTerm && !lineEndpoints.has(s)) continue;
          cnt++;
        }
        if (cnt === 0) continue;
        const theoreticalMin = cyc / cnt;
        if (theoreticalMin > maxWait + 1e-6 && (!worst || theoreticalMin > worst.theoreticalMin)) {
          worst = { s, d, cnt, theoreticalMin };
        }
      }
    }
    return worst;
  }

  /* ==================== あいことば エンコード / デコード ==================== */
  function encodePassphrase(draft) {
    if (!draft.isVerified || (draft.authorStar || 0) < 2) {
      throw new Error('テストプレイで★2以上クリアすると発行できます。');
    }

    const writer = new BitWriter();
    const cycIdx = Math.max(0, CYCLE_CHOICES.indexOf(Number(draft.cycle) || 60));
    const mainCount = Math.max(5, Math.min(11, draft.stations.length));
    const hasBranch = draft.hasBranch ? 1 : 0;
    const bidir = draft.bidirectional ? 1 : 0;

    // ヘッダ
    writer.write(FORMAT_VERSION, 3);
    writer.write(cycIdx, 2);
    writer.write(bidir, 1);
    writer.write(mainCount - 5, 4);
    writer.write(hasBranch, 1);
    if (hasBranch) {
      writer.write(Math.max(1, Math.min(mainCount - 2, Number(draft.branchFrom) || 3)), 4);
    }
    writer.write(Number(draft.titlePreIdx) & 31, 5);
    writer.write(Number(draft.titlePostIdx) & 31, 5);
    writer.write(draft.authorStar >= 3 ? 1 : 0, 1);

    // 設備
    for (let i = 0; i < mainCount; i++) {
      const eqIdx = Math.max(0, EQUIP_CODES.indexOf(draft.stations[i].equip));
      writer.write(eqIdx, 2);
    }
    if (bidir) {
      for (let i = 0; i < mainCount - 1; i++) {
        writer.write(draft.stations[i].singleNext ? 1 : 0, 1);
      }
      writer.write(Number(draft.crossFlags) & 3, 2);
    }

    // 列車（作者が解いた正解時刻は保存せず、固定スジのみ depA を保存）
    const trains = draft.trains.slice(0, 10);
    writer.write(trains.length, 4);
    for (const tr of trains) {
      const tIdx = Math.max(0, TRAIN_TYPES_CODE.indexOf(tr.type));
      writer.write(tIdx, 3);
      if (bidir) {
        writer.write(tr.dir === 'up' ? 1 : 0, 1);
      }
      writer.write(tr.locked ? 1 : 0, 1);
      if (tr.locked) {
        writer.write(Math.max(0, Math.min(127, Math.floor(Number(tr.depA) || 0))), 7);
      }
      const mode = hasBranch ? Math.max(0, Math.min(2, Number(tr.routeMode) || 0)) : Math.max(0, Math.min(1, Number(tr.routeMode) || 0));
      writer.write(mode, 2);
      if (mode === 1) {
        writer.write(Math.max(2, Math.min(mainCount - 2, Number(tr.endStation) || (mainCount - 2))), 4);
      }
    }

    // 条件
    const goals = draft.goals || {};
    writer.write(Math.min(127, Math.max(0, Number(goals.maxLocalWait) || 0)), 7);
    writer.write(Math.min(127, Math.max(0, Number(goals.maxExpressWait) || 0)), 7);
    writer.write(Math.min(127, Math.max(0, Number(goals.maxDuration) || 0)), 7);
    writer.write(Math.min(15, Math.max(0, Number(goals.maxFleet) || 0)), 4);
    writer.write(Math.min(7, Math.max(0, Number(goals.minTransfers) || 0)), 3);

    // 6bit境界まで0パディング + CRC-12 (12bit = 2文字)
    writer.padTo6();
    const crc = computeCRC12(writer.bits);
    writer.write(crc, 12);

    let chars = '';
    for (let i = 0; i < writer.bits.length; i += 6) {
      let val = 0;
      for (let b = 0; b < 6; b++) {
        val = (val << 1) | writer.bits[i + b];
      }
      chars += HIRAGANA_CHARS[val];
    }
    return {
      raw: chars,
      formatted: formatPassphrase(chars),
      length: chars.length
    };
  }

  function decodePassphrase(inputText) {
    const INVALID_MSG = 'あいことばがちがいます（入力ミスや文字欠けがないか確認してください）';
    const norm = normalizePassphraseInput(inputText);
    if (norm.length < 6) {
      return { ok: false, error: INVALID_MSG };
    }

    const allBits = [];
    for (let i = 0; i < norm.length; i++) {
      const idx = CHAR_TO_IDX[norm[i]];
      if (idx === undefined) {
        return { ok: false, error: INVALID_MSG };
      }
      for (let b = 5; b >= 0; b--) {
        allBits.push((idx >>> b) & 1);
      }
    }

    if (allBits.length < 18) {
      return { ok: false, error: INVALID_MSG };
    }

    const payloadBits = allBits.slice(0, allBits.length - 12);
    const crcBits = allBits.slice(allBits.length - 12);
    let storedCrc = 0;
    for (let i = 0; i < 12; i++) storedCrc = (storedCrc << 1) | crcBits[i];
    const calcCrc = computeCRC12(payloadBits);
    if (storedCrc !== calcCrc) {
      return { ok: false, error: INVALID_MSG };
    }

    try {
      const reader = new BitReader(payloadBits);
      const version = reader.read(3);
      if (version !== FORMAT_VERSION) {
        return { ok: false, error: '新しいバージョンのあいことばです' };
      }

      const cycIdx = reader.read(2);
      if (cycIdx >= CYCLE_CHOICES.length) return { ok: false, error: INVALID_MSG };
      const cycle = CYCLE_CHOICES[cycIdx];
      const bidirectional = reader.read(1) === 1;
      const stationOffset = reader.read(4);
      const mainCount = stationOffset + 5;
      if (mainCount < 5 || mainCount > 11) return { ok: false, error: INVALID_MSG };

      const hasBranch = reader.read(1) === 1;
      const branchFrom = hasBranch ? reader.read(4) : 3;
      if (hasBranch && (branchFrom < 1 || branchFrom > mainCount - 2)) {
        return { ok: false, error: INVALID_MSG };
      }

      const titlePreIdx = reader.read(5);
      const titlePostIdx = reader.read(5);
      const authorStar = reader.read(1) === 1 ? 3 : 2;

      const stations = [];
      for (let i = 0; i < mainCount; i++) {
        const eqIdx = reader.read(2);
        stations.push({
          idx: i,
          name: String.fromCharCode(65 + i),
          equip: EQUIP_CODES[eqIdx] || 'none',
          singleNext: false
        });
      }

      let crossFlags = 0;
      if (bidirectional) {
        for (let i = 0; i < mainCount - 1; i++) {
          stations[i].singleNext = reader.read(1) === 1;
        }
        crossFlags = reader.read(2);
      }

      const trainCount = reader.read(4);
      if (trainCount < 1 || trainCount > 10) return { ok: false, error: INVALID_MSG };

      const typeSeq = {};
      const trains = [];
      for (let i = 0; i < trainCount; i++) {
        const tCode = reader.read(3);
        const type = TRAIN_TYPES_CODE[tCode];
        if (!type) return { ok: false, error: INVALID_MSG };
        const dir = bidirectional ? (reader.read(1) === 1 ? 'up' : 'down') : 'down';
        const locked = reader.read(1) === 1;
        const depA = locked ? reader.read(7) : 0;
        const routeMode = reader.read(2);
        const endStation = routeMode === 1 ? reader.read(4) : (mainCount - 1);

        const prefixMap = { local: 'L', semi: 'S', express: 'E', rapid: 'R', freight: 'F' };
        const pfx = (dir === 'up' ? 'U' : '') + (prefixMap[type] || 'T');
        typeSeq[pfx] = (typeSeq[pfx] || 0) + 1;

        trains.push({
          id: `${pfx}${typeSeq[pfx]}`,
          type,
          dir,
          depA: depA % cycle,
          locked,
          routeMode,
          endStation,
          dwells: {}
        });
      }

      const maxLocalWait = reader.read(7);
      const maxExpressWait = reader.read(7);
      const maxDuration = reader.read(7);
      const maxFleet = reader.read(4);
      const minTransfers = reader.read(3);

      if (reader.remaining() >= 6) {
        return { ok: false, error: INVALID_MSG };
      }

      const draft = {
        draftId: 'shared_' + Date.now(),
        updatedAt: Date.now(),
        titlePreIdx,
        titlePostIdx,
        memo: `作者認証記録：★${authorStar}`,
        cycle,
        bidirectional,
        hasBranch,
        branchFrom,
        crossFlags,
        stations,
        trains,
        goals: { maxLocalWait, maxExpressWait, maxDuration, maxFleet, minTransfers },
        isVerified: true,
        authorStar
      };

      const stage = buildStageFromCustomConfig(draft, { resetPositions: true, isPassphrasePlay: true });
      return { ok: true, draft, stage };
    } catch (_) {
      return { ok: false, error: INVALID_MSG };
    }
  }

  /* ==================== 個人編集用 CSV 保存／読込（正式実装） ==================== */
  function csvEscape(val) {
    const s = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function parseCSVRows(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cur = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(cur);
          cur = '';
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          row.push(cur);
          rows.push(row);
          row = [];
          cur = '';
        } else if (ch === '\n') {
          row.push(cur);
          rows.push(row);
          row = [];
          cur = '';
        } else {
          cur += ch;
        }
      }
    }
    if (cur.length > 0 || row.length > 0) {
      row.push(cur);
      rows.push(row);
    }
    return rows;
  }

  function serializeDraftCSV(draft) {
    const lines = [];
    lines.push('#DRAFT_META,formatVersion,titlePreIdx,titlePostIdx,cycle,bidirectional,hasBranch,branchFrom,crossFlags,memo');
    lines.push([
      'DRAFT_META',
      FORMAT_VERSION,
      draft.titlePreIdx || 0,
      draft.titlePostIdx || 0,
      draft.cycle || 60,
      draft.bidirectional ? 'true' : 'false',
      draft.hasBranch ? 'true' : 'false',
      draft.hasBranch ? (draft.branchFrom ?? 3) : '',
      draft.crossFlags || 0,
      csvEscape(draft.memo || '')
    ].join(','));

    lines.push('#STATIONS,idx,name,equip(none/pass/freight/shared),singleNext');
    for (let i = 0; i < draft.stations.length; i++) {
      const st = draft.stations[i];
      lines.push([
        'ST',
        i,
        csvEscape(st.name || String.fromCharCode(65 + i)),
        st.equip || 'none',
        st.singleNext ? 'true' : 'false'
      ].join(','));
    }

    lines.push('#TRAINS,id,type,dir,depA,locked,routeMode,endStation,dwells(stIdx:units;...)');
    for (const tr of draft.trains) {
      const dwellStr = Object.entries(tr.dwells || {})
        .filter(([, v]) => Number(v) > 0)
        .map(([k, v]) => `${k}:${Math.min(MAX_DWELL_EXT, Number(v) || 0)}`)
        .join(';');
      lines.push([
        'TR',
        csvEscape(tr.id),
        tr.type,
        tr.dir || 'down',
        Math.floor(Number(tr.depA) || 0),
        tr.locked ? 'true' : 'false',
        Number(tr.routeMode) || 0,
        Number(tr.routeMode) === 1 ? (tr.endStation ?? '') : '',
        csvEscape(dwellStr)
      ].join(','));
    }

    const g = draft.goals || {};
    lines.push('#GOALS,maxLocalWait,maxExpressWait,maxDuration,maxFleet,minTransfers');
    lines.push([
      'GL',
      g.maxLocalWait || 0,
      g.maxExpressWait || 0,
      g.maxDuration || 0,
      g.maxFleet || 0,
      g.minTransfers || 0
    ].join(','));

    return '\uFEFF' + lines.join('\r\n');
  }

  function exportDraftCSV(draft) {
    const content = serializeDraftCSV(draft);
    const bom = new Uint8Array([0xEF, 0xBB, 0xBF]);
    const bodyWithoutBom = content.replace(/^\uFEFF/, '');
    const blob = new Blob([bom, bodyWithoutBom], { type: 'text/csv;charset=utf-8;' });
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const filename = `sujiya_draft_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}.csv`;
    return { blob, filename, text: content };
  }

  function importDraftCSV(csvText) {
    const rows = parseCSVRows(csvText);
    if (!rows.length) {
      return { ok: false, error: 'CSVファイルが空です。' };
    }

    let hasMetaHeader = false;
    let meta = null;
    const stations = [];
    const trains = [];
    let goals = null;

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const cols = rows[rIdx];
      const lineNo = rIdx + 1;
      if (cols.length === 1 && cols[0].trim() === '') continue;
      const head = (cols[0] || '').trim();

      if (head === '#DRAFT_META') {
        hasMetaHeader = true;
        continue;
      }
      if (head.startsWith('#')) continue;

      if (head === 'DRAFT_META') {
        if (cols.length < 9) {
          return { ok: false, error: `${lineNo}行目：DRAFT_META の列数が不足しています。` };
        }
        const fVer = Number(cols[1]);
        if (fVer !== FORMAT_VERSION) {
          return { ok: false, error: `${lineNo}行目：未対応の formatVersion (${cols[1]}) です。` };
        }
        const cycle = Number(cols[4]);
        if (!CYCLE_CHOICES.includes(cycle)) {
          return { ok: false, error: `${lineNo}行目：未対応のサイクル長 (${cols[4]}) です。` };
        }
        meta = {
          titlePreIdx: Math.max(0, Math.min(31, Number(cols[2]) || 0)),
          titlePostIdx: Math.max(0, Math.min(31, Number(cols[3]) || 0)),
          cycle,
          bidirectional: cols[5] === 'true',
          hasBranch: cols[6] === 'true',
          branchFrom: cols[7] !== '' ? (Number(cols[7]) || 3) : 3,
          crossFlags: Number(cols[8]) || 0,
          memo: cols[9] !== undefined ? cols[9] : ''
        };
      } else if (head === 'ST') {
        if (cols.length < 5) {
          return { ok: false, error: `${lineNo}行目：駅データ(ST)の列数が不足しています。` };
        }
        const equip = EQUIP_CODES.includes(cols[3]) ? cols[3] : 'none';
        const parsedIdx = cols[1] !== '' ? Number(cols[1]) : NaN;
        stations.push({
          idx: Number.isFinite(parsedIdx) ? parsedIdx : stations.length,
          name: (cols[2] || String.fromCharCode(65 + stations.length)).slice(0, 4),
          equip,
          singleNext: cols[4] === 'true'
        });
      } else if (head === 'TR') {
        if (cols.length < 8) {
          return { ok: false, error: `${lineNo}行目：列車データ(TR)の列数が不足しています。` };
        }
        const type = TRAIN_TYPES_CODE.includes(cols[2]) ? cols[2] : null;
        if (!type) {
          return { ok: false, error: `${lineNo}行目：未知の列車種別 (${cols[2]}) です。` };
        }
        const dwells = {};
        const dwellRaw = (cols[8] || '').trim();
        if (dwellRaw) {
          for (const pair of dwellRaw.split(';')) {
            if (!pair) continue;
            const [sStr, uStr] = pair.split(':');
            const sNum = Number(sStr);
            const uNum = Number(uStr);
            if (!Number.isFinite(sNum) || !Number.isFinite(uNum)) {
              return { ok: false, error: `${lineNo}行目：dwells書式エラー (${pair})。` };
            }
            dwells[sNum] = Math.max(0, Math.min(MAX_DWELL_EXT, uNum));
          }
        }
        trains.push({
          id: (cols[1] || `T${trains.length + 1}`).slice(0, 6),
          type,
          dir: cols[3] === 'up' ? 'up' : 'down',
          depA: Math.max(0, Number(cols[4]) || 0),
          locked: cols[5] === 'true',
          routeMode: Math.max(0, Math.min(2, Number(cols[6]) || 0)),
          endStation: cols[7] !== '' ? (Number(cols[7]) || 3) : 3,
          dwells
        });
      } else if (head === 'GL') {
        if (cols.length < 6) {
          return { ok: false, error: `${lineNo}行目：クリア条件(GL)の列数が不足しています。` };
        }
        goals = {
          maxLocalWait: Math.max(0, Math.min(127, Number(cols[1]) || 0)),
          maxExpressWait: Math.max(0, Math.min(127, Number(cols[2]) || 0)),
          maxDuration: Math.max(0, Math.min(127, Number(cols[3]) || 0)),
          maxFleet: Math.max(0, Math.min(15, Number(cols[4]) || 0)),
          minTransfers: Math.max(0, Math.min(7, Number(cols[5]) || 0))
        };
      } else {
        return { ok: false, error: `${lineNo}行目：不明なセクション行 (${head}) です。` };
      }
    }

    if (!hasMetaHeader || !meta) {
      return { ok: false, error: '#DRAFT_META ヘッダまたは DRAFT_META 行が見つかりません。' };
    }
    if (stations.length < 5 || stations.length > 11) {
      return { ok: false, error: `駅数(${stations.length})が範囲外(5〜11)です。` };
    }
    if (trains.length === 0) {
      return { ok: false, error: '列車データ(TR)が1件も見つかりません。' };
    }

    stations.sort((a, b) => a.idx - b.idx);
    const nSt = stations.length;
    stations.forEach((s, i) => {
      s.idx = i;
      if (i === 0 || i === nSt - 1) s.equip = 'none';
      if (i === nSt - 1) s.singleNext = false;
      if (!meta.bidirectional) {
        s.singleNext = false;
        if (s.equip === 'shared') s.equip = 'pass';
      }
    });

    meta.branchFrom = Math.max(1, Math.min(nSt - 2, Number(meta.branchFrom) || 3));
    if (!meta.bidirectional) {
      meta.crossFlags = 0;
    } else if (!meta.hasBranch) {
      meta.crossFlags = (Number(meta.crossFlags) || 0) & 1;
    } else {
      meta.crossFlags = (Number(meta.crossFlags) || 0) & 3;
    }

    const usedIds = new Set();
    const pfxMap = { local: 'L', semi: 'S', express: 'E', rapid: 'R', freight: 'F' };
    const sanitizedTrains = trains.slice(0, 10).map(tr => {
      const dir = meta.bidirectional ? tr.dir : 'down';
      const routeMode = (!meta.hasBranch && tr.routeMode === 2) ? 0 : tr.routeMode;
      const endStation = Math.max(2, Math.min(nSt - 2, Number(tr.endStation) || Math.max(2, nSt - 2)));
      const cleanDwells = {};
      for (const [k, v] of Object.entries(tr.dwells || {})) {
        const sIdx = Number(k);
        if (sIdx > 0 && sIdx < nSt - 1 && v > 0) cleanDwells[sIdx] = v;
      }
      let id = tr.id;
      if (!id || usedIds.has(id)) {
        const pfx = (meta.bidirectional && dir === 'up' ? 'U' : '') + (pfxMap[tr.type] || 'T');
        let num = 1;
        while (usedIds.has(`${pfx}${num}`)) num++;
        id = `${pfx}${num}`;
      }
      usedIds.add(id);
      return {
        ...tr,
        id,
        dir,
        depA: tr.depA % meta.cycle,
        routeMode,
        endStation,
        dwells: cleanDwells
      };
    });

    const sanitizedGoals = goals || { maxLocalWait: 0, maxExpressWait: 0, maxDuration: 0, maxFleet: 0, minTransfers: 0 };
    if (!meta.bidirectional) sanitizedGoals.maxFleet = 0;

    const draft = {
      draftId: 'csv_' + Date.now(),
      updatedAt: Date.now(),
      ...meta,
      stations,
      trains: sanitizedTrains,
      goals: sanitizedGoals,
      isVerified: false,
      authorStar: 0
    };
    return { ok: true, draft };
  }

  /* ==========================================================================
   * 【実装準備】共有用CSV出力仕様の場合（現在は「あいことば方式」に一本化中）
   * ※個人の編集データ保存には正式実装の exportDraftCSV / importDraftCSV を使用する。
   * 将来的に「問題配布用（正解時刻リセット済み）のCSV共有」を有効化する際は
   * 以下をコメント解除し、Step 4 の発行モーダルへ結線する。
   * ==========================================================================
   *
   * function exportShareableCSV(verifiedStageConfig) {
   *   // 固定スジ以外の depA を初期位置へリセットし、dwells を全消去した配布用CSVを生成
   *   const sanitizedTrains = verifiedStageConfig.trains.map((tr, i) => ({
   *     ...tr,
   *     depA: tr.locked ? tr.depA : Math.floor((verifiedStageConfig.cycle / verifiedStageConfig.trains.length) * i),
   *     dwells: {}
   *   }));
   *   const lines = [
   *     '#SHARE_META,version,title,cycle,bidirectional,authorStar',
   *     `SHARE_META,1,${verifiedStageConfig.title},${verifiedStageConfig.cycle},${verifiedStageConfig.bidirectional},${verifiedStageConfig.authorStar}`,
   *     // ... ST / TR(sanitizedTrains) / GL を出力 ...
   *   ];
   *   const bom = new Uint8Array([0xEF, 0xBB, 0xBF]);
   *   return new Blob([bom, lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
   * }
   *
   * function importShareableCSV(csvText) {
   *   // 共有用CSVをパースし、カスタムプレイモードで直接起動する
   * }
   */

  /* ==================== 下書き保存スロット (localStorage 最大5件) ==================== */
  let memoryDraftSlots = [];

  function loadDraftSlots() {
    try {
      if (global.localStorage) {
        const raw = global.localStorage.getItem(DRAFTS_STORAGE_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            memoryDraftSlots = arr;
            return arr;
          }
        }
      }
    } catch (_) {}
    return memoryDraftSlots;
  }

  function saveDraftSlots(slots) {
    const trimmed = slots.slice(0, MAX_DRAFTS);
    memoryDraftSlots = trimmed;
    try {
      if (global.localStorage) {
        global.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(trimmed));
      }
    } catch (_) {}
    return trimmed;
  }

  function upsertDraftSlot(draft) {
    const slots = loadDraftSlots().filter(s => s.draftId !== draft.draftId);
    const saved = cloneDraft(draft);
    saved.updatedAt = Date.now();
    slots.unshift(saved);
    return saveDraftSlots(slots);
  }

  function deleteDraftSlot(draftId) {
    const slots = loadDraftSlots().filter(s => s.draftId !== draftId);
    return saveDraftSlots(slots);
  }

  global.SujiyaShareCodec = {
    DRAFTS_STORAGE_KEY,
    MAX_DRAFTS,
    HIRAGANA_CHARS,
    TITLE_PRE,
    TITLE_POST,
    CYCLE_CHOICES,
    EQUIP_CODES,
    TRAIN_TYPES_CODE,
    createBlankDraft,
    cloneDraft,
    cloneStageToDraft,
    getDraftTitle,
    buildStageFromCustomConfig,
    validateCustomDraft,
    encodePassphrase,
    decodePassphrase,
    serializeDraftCSV,
    exportDraftCSV,
    importDraftCSV,
    loadDraftSlots,
    upsertDraftSlot,
    deleteDraftSlot
  };
})(window);
