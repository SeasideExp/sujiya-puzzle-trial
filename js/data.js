(function (global) {
  'use strict';

  /* =========================================================================
   * 1. 定数・汎用列車ビルダー・全18ステージ定義（1マス＝30秒、標準1周期＝60マス）
   * ========================================================================= */
  const APP_VERSION = 'v.0.51';

  const DEFAULT_CYCLE = 60;            // 標準30分00秒 = 60マス（ステージごとに上書き可）
  const CYCLE = DEFAULT_CYCLE;
  const CYCLE_SHIFTS = [-2, -1, 0, 1]; // サイクル超え実線折り返し＆判定用シフト
  const MIN_HEADWAY = 4;               // 最小続行時隔 2分00秒 = 4マス
  const FREIGHT_SIDING_MARGIN = 6;     // 貨物待避時の進入・進出最小時隔 3分00秒 = 6マス
  const FREIGHT_MIN_DWELL = 12;        // 貨物待避時の最小待避時間 6分00秒 = 12マス
  const MAX_DWELL_EXT = 36;            // 待避時間上限 18分00秒 = 36マス（60分サイクル対応）
  const CROSS_MARGIN = 3;              // 平面交差（交差支障）の必要クロスタイム 1分30秒 = 3マス
  const TURNAROUND_MIN = 6;            // A面 終端駅での最小折り返し時間 3分00秒 = 6マス
  const SINGLE_EXCHANGE_MARGIN = 2;    // 単線区間の交換時隔 1分00秒 = 2マス
  const SHARED_SIDING_MARGIN = 2;      // 上下共用中線の前後マージン 1分00秒 = 2マス
  const EPS = 1e-6;
  const STORAGE_KEY = 'sujiya_puzzle_v10_all18';
  const SPEEDS = [1, 1.5, 2, 3];

  function getCycle(stage) {
    return (stage && stage.cycle) || DEFAULT_CYCLE;
  }

  const STATIONS_7 = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const STATIONS_11 = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
  const STATIONS_BRANCH = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'X', 'Y', 'Z']; // 0..6本線, 7..9支線(D=3分岐)
  const STATIONS_ADV_A = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'X', 'Y', 'Z']; // 0..8本線, 9..11支線(D=3分岐)
  const STATIONS_ADV_B = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']; // 0..9一直線（60分サイクル）
  const STATIONS_MA2 = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'X', 'Y']; // 0..6本線, 7..8支線(D=3分岐)
  const STATIONS_MB1 = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']; // 0..7全単線
  const STATIONS_MB2 = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']; // 0..8混合幹線

  const CATEGORIES = [
    { id: 'beginner',     label: '入門･初級', stageIds: ['intro', 'b1', 'b2', 'b3'] },
    { id: 'intermediate', label: '中級',      stageIds: ['m1_1', 'm1_2', 'm2_1', 'm2_2', 'm3_1', 'm3_2'] },
    { id: 'advanced',     label: '上級',      stageIds: ['a1', 'a2', 'b_1', 'b_2'] },
    { id: 'master',       label: '達人',      stageIds: ['ma1', 'ma2', 'mb1', 'mb2'] }
  ];

  const STAGE_ORDER = [
    'intro', 'b1', 'b2', 'b3',
    'm1_1', 'm1_2', 'm2_1', 'm2_2', 'm3_1', 'm3_2',
    'a1', 'a2', 'b_1', 'b_2',
    'ma1', 'ma2', 'mb1', 'mb2'
  ];

  const TYPE_RANK = {
    freight: 0,
    local:   1,
    semi:    2,
    express: 3,
    rapid:   4
  };

  const TRAIN_TYPE_META = {
    freight: { label: '貨物', color: '#78350f', light: '#fef3c7', activeCls: 'active-freight' },
    local:   { label: '各停', color: '#2563eb', light: '#dbeafe', activeCls: 'active-local' },
    semi:    { label: '準急', color: '#059669', light: '#d1fae5', activeCls: 'active-semi' },
    express: { label: '急行', color: '#dc2626', light: '#fee2e2', activeCls: 'active-express' },
    rapid:   { label: '快急', color: '#9333ea', light: '#f3e8ff', activeCls: 'active-rapid' }
  };

  function makeLocalSegments(route, run = 4) {
    const segs = [];
    for (let i = 0; i < route.length - 1; i++) {
      segs.push({ from: route[i], to: route[i + 1], run });
    }
    return segs;
  }

  /**
   * 列車定義ビルダー（貨物・各停・準急・急行・快急の5種別に対応）
   */
  function mkTrain({
    id, type, depA, route, stops, segments, dwells = {}, locked = false,
    badge = '', colorOverride = null, lightOverride = null, lockedDesc = '',
    dir = 'down', noSiding = false
  }) {
    const palette = TRAIN_TYPE_META[type];

    return {
      id,
      short: id,
      type,
      dir,
      noSiding,
      badge,
      color: colorOverride || palette.color,
      light: lightOverride || palette.light,
      depA,
      route,
      stops: stops || route,
      segments: segments || makeLocalSegments(route),
      dwells: { ...dwells },
      locked,
      lockedDesc
    };
  }

  const ROUTE_7 = [0, 1, 2, 3, 4, 5, 6];
  const ROUTE_11 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const ROUTE_F = [0, 1, 2, 3, 4, 5];
  const ROUTE_BR = [0, 1, 2, 3, 7, 8, 9];

  // 上級A用ルート・セグメント（A〜I＋D分岐X〜Z）
  const ROUTE_ADV_A_MAIN = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const ROUTE_ADV_A_BR = [0, 1, 2, 3, 9, 10, 11];
  const SEG_ADV_A_S1 = [
    { from: 0, to: 2, run: 5 },
    { from: 2, to: 3, run: 3 },
    { from: 3, to: 5, run: 5 },
    { from: 5, to: 6, run: 4 },
    { from: 6, to: 7, run: 4 },
    { from: 7, to: 8, run: 4 }
  ];
  const SEG_ADV_A_E1 = [
    { from: 0, to: 2, run: 5 },
    { from: 2, to: 5, run: 7 },
    { from: 5, to: 8, run: 7 }
  ];
  const SEG_ADV_A_R1 = [
    { from: 0, to: 5, run: 9 },
    { from: 5, to: 8, run: 7 }
  ];

  // 上級B用ルート・セグメント（A〜J・60分サイクル / 停車駅数に応じてスジを寝かせる）
  const ROUTE_ADV_B = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const SEG_ADV_B_T1 = [{ from: 0, to: 9, run: 27 }]; // ノンストップ: 所要13:30(27)
  const SEG_ADV_B_T2 = [ // 3駅停車: 走行35 + 停車3 = 所要19:00(38)
    { from: 0, to: 2, run: 8 },
    { from: 2, to: 4, run: 8 },
    { from: 4, to: 6, run: 8 },
    { from: 6, to: 9, run: 11 }
  ];
  const SEG_ADV_B_T3 = [ // 1駅停車: 走行29 + 停車1 = 所要15:00(30)
    { from: 0, to: 4, run: 13 },
    { from: 4, to: 9, run: 16 }
  ];
  const SEG_ADV_B_T4 = [ // 2駅停車: 走行32 + 停車2 = 所要17:00(34)
    { from: 0, to: 4, run: 14 },
    { from: 4, to: 6, run: 7 },
    { from: 6, to: 9, run: 11 }
  ];

  // 達人編用ルート・セグメント（上下線）
  const ROUTE_7_UP = [6, 5, 4, 3, 2, 1, 0];
  const SEG_7_D_UP = [{ from: 6, to: 3, run: 8 }, { from: 3, to: 0, run: 8 }];
  const SEG_7_CE_UP = [{ from: 6, to: 4, run: 5 }, { from: 4, to: 2, run: 5 }, { from: 2, to: 0, run: 5 }];
  const ROUTE_MA2_BR_D = [0, 1, 2, 3, 7, 8];
  const ROUTE_MA2_BR_U = [8, 7, 3, 2, 1, 0];
  const SEG_MA2_S_D = [
    { from: 0, to: 2, run: 4 },
    { from: 2, to: 3, run: 3 },
    { from: 3, to: 4, run: 4 },
    { from: 4, to: 5, run: 4 },
    { from: 5, to: 6, run: 4 }
  ];
  const SEG_MA2_S_U = [
    { from: 6, to: 5, run: 4 },
    { from: 5, to: 4, run: 4 },
    { from: 4, to: 3, run: 4 },
    { from: 3, to: 2, run: 3 },
    { from: 2, to: 0, run: 4 }
  ];

  const ROUTE_MB1_D = [0, 1, 2, 3, 4, 5, 6, 7];
  const ROUTE_MB1_U = [7, 6, 5, 4, 3, 2, 1, 0];
  const ROUTE_MB2_D = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const ROUTE_MB2_U = [8, 7, 6, 5, 4, 3, 2, 1, 0];

  // 共通セグメント定義
  const SEG_7_D = [{ from: 0, to: 3, run: 8 }, { from: 3, to: 6, run: 8 }];
  const SEG_7_CE = [{ from: 0, to: 2, run: 5 }, { from: 2, to: 4, run: 5 }, { from: 4, to: 6, run: 5 }];
  const SEG_7_NONSTOP = [{ from: 0, to: 6, run: 12 }];

  const SEG_11_CFI = [
    { from: 0, to: 2, run: 5 },
    { from: 2, to: 5, run: 7 },
    { from: 5, to: 8, run: 7 },
    { from: 8, to: 10, run: 5 }
  ];
  const SEG_11_F = [
    { from: 0, to: 5, run: 10 },
    { from: 5, to: 10, run: 10 }
  ];
  // 中級2用急行（F→Kを7:00=14マスに設定し、F〜K無待避でも後半9:00〜10:30の解が成立）
  const SEG_11_F_M2 = [
    { from: 0, to: 5, run: 10 },
    { from: 5, to: 10, run: 14 }
  ];
  const SEG_11_BGI = [
    { from: 0, to: 1, run: 3 },
    { from: 1, to: 6, run: 11 },
    { from: 6, to: 8, run: 5 },
    { from: 8, to: 10, run: 5 }
  ];
  // 末端各停化準急（A→C 5, C→F 6, F〜K 各4）
  const SEG_11_ENDLOCAL = [
    { from: 0, to: 2, run: 5 },
    { from: 2, to: 5, run: 6 },
    { from: 5, to: 6, run: 4 },
    { from: 6, to: 7, run: 4 },
    { from: 7, to: 8, run: 4 },
    { from: 8, to: 9, run: 4 },
    { from: 9, to: 10, run: 4 }
  ];

  /**
   * 全18ステージ定義（すべて数学的にクリア・★3解法を検証済み）
   */
  const STAGES = {
    /* ---------- 入門 (1ステージ) ---------- */
    intro: {
      id: 'intro',
      category: 'beginner',
      tabLabel: '入門',
      topDesc: 'D駅待避の基本',
      title: '入門（D駅待避）',
      nextStageId: 'b1',
      nextLabel: '次へ：初級1（C・E駅待避）に挑戦 →',
      caption: '入門：A〜G(7駅) D駅待避（各停2・急行1）',
      stations: STATIONS_7,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [3],
      highlightStations: [0, 3, 6],
      types: ['local', 'express'],
      waitConditions: [
        {
          id: 'local_all',
          label: '各停の最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6],
          maxClear: 36, // 18:00
          maxStar3: 35  // 17:30
        }
      ],
      initialTrains: [
        mkTrain({ id: 'L1', type: 'local',   depA: 0,  route: ROUTE_7, dwells: { 3: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 30, route: ROUTE_7, dwells: { 3: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'E1', type: 'express', depA: 10, route: ROUTE_7, stops: [0, 3, 6], segments: SEG_7_D, dwells: { 3: 0 } })
      ],
      hints: [
        { title: 'ヒント 1：D駅で急行に追い抜かせよう', body: '初期状態ではL1が急行E1に追いつかれます。L1を選び「D駅待避」を 4:00 まで増やしてE1を先に通しましょう。' },
        { title: 'ヒント 2：手前をあえて不均等にする', body: 'L1がD駅で待つとD〜G駅の待ち時間が偏ります。L2のA駅発を遅らせて全駅の最大待ちを均しましょう。' },
        { title: 'ヒント 3：★3（17:30以内）の解法例', body: 'L1＝00:00（D待避 4:00）、E1＝05:00、L2＝17:00（待避なし）で全駅最大待ち 17:00 の★3達成です！' }
      ]
    },

    /* ---------- 初級 (3ステージ) ---------- */
    b1: {
      id: 'b1',
      category: 'beginner',
      tabLabel: '初級1',
      topDesc: 'C・E 2駅待避',
      title: '初級1（C・E駅待避）',
      nextStageId: 'b2',
      nextLabel: '次へ：初級2（急行・固定スジ）へ →',
      caption: '初級1：A〜G(7駅) C・E待避（各停3・急行2）',
      stations: STATIONS_7,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 4],
      highlightStations: [0, 2, 4, 6],
      types: ['local', 'express'],
      waitConditions: [
        {
          id: 'local_all',
          label: '各停の最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6],
          maxClear: 24, // 12:00
          maxStar3: 23  // 11:30
        },
        {
          id: 'exp_all',
          label: '急行の最大待ち',
          shortLabel: '急行',
          types: ['express'],
          stations: [0, 2, 4, 6],
          maxClear: 32, // 16:00
          maxStar3: 32
        }
      ],
      initialTrains: [
        mkTrain({ id: 'L1', type: 'local',   depA: 0,  route: ROUTE_7, dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 20, route: ROUTE_7, dwells: { 2: 0, 4: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 40, route: ROUTE_7, dwells: { 2: 0, 4: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' }),
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_7, stops: [0, 2, 4, 6], segments: SEG_7_CE, dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'E2', type: 'express', depA: 30, route: ROUTE_7, stops: [0, 2, 4, 6], segments: SEG_7_CE, dwells: { 2: 0, 4: 0 }, colorOverride: '#b91c1c', lightOverride: '#fecaca' })
      ],
      hints: [
        { title: 'ヒント 1：待避は1本だけでOK', body: '各停3本のうち2本は急行の隙間を逃げ切れます。1本だけをC駅またはE駅で待避させましょう。' },
        { title: 'ヒント 2：★3（11:30以内）の解法例', body: 'E1＝00:00、E2＝15:00、L1＝03:30、L2＝11:00（C待避 4:00）、L3＝22:00 で全駅 11:30 の★3達成です！' }
      ]
    },

    b2: {
      id: 'b2',
      category: 'beginner',
      tabLabel: '初級2',
      topDesc: '固定急行と待避',
      title: '初級2（急行・固定スジ）',
      nextStageId: 'b3',
      nextLabel: '次へ：初級3（朝ラッシュ）に挑戦 →',
      caption: '初級2：E1固定ノンストップ（各停3・準急1・急行1）',
      stations: STATIONS_7,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 4],
      highlightStations: [0, 2, 4, 6],
      types: ['local', 'semi', 'express'],
      waitConditions: [
        {
          id: 'local_all',
          label: '各停の最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6],
          maxClear: 25, // 12:30
          maxStar3: 23  // 11:30
        },
        {
          id: 'prio_ag',
          label: '優等(A･G)最大待ち',
          shortLabel: '優等',
          types: ['semi', 'express'],
          stations: [0, 6],
          maxClear: 36, // 18:00
          maxStar3: 36
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_7, stops: [0, 6], segments: SEG_7_NONSTOP, locked: true, lockedDesc: '急行 E1：A発 00:00 → ノンストップ → G着 06:00' }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 28, route: ROUTE_7, stops: [0, 2, 4, 6], segments: SEG_7_CE, dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'L1', type: 'local',   depA: 2,  route: ROUTE_7, dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 22, route: ROUTE_7, dwells: { 2: 0, 4: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 42, route: ROUTE_7, dwells: { 2: 0, 4: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：固定急行E1を基準に配置', body: '赤い急行E1は動かせません。準急S1を14:30頃に置くと優等の間隔が綺麗に収まります。' },
        { title: 'ヒント 2：★3（11:30以内）の解法例', body: 'S1＝14:30、L1＝03:00、L2＝10:30（C待避 4:00）、L3＝22:00（E待避 4:00）で全駅 11:30 の★3達成です！' }
      ]
    },

    b3: {
      id: 'b3',
      category: 'beginner',
      tabLabel: '初級3',
      topDesc: '準急3本ラッシュ',
      title: '初級3（朝ラッシュ）',
      nextStageId: 'm1_1',
      nextLabel: '中級編へ：1-1（11駅・均等）へ →',
      caption: '初級3：朝ラッシュ計7本（各停3・準急3・急行1）',
      stations: STATIONS_7,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 4],
      highlightStations: [0, 2, 4, 6],
      types: ['local', 'semi', 'express'],
      waitConditions: [
        {
          id: 'local_all',
          label: '各停の最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6],
          maxClear: 30, // 15:00
          maxStar3: 27  // 13:30
        },
        {
          id: 'prio_ag',
          label: '優等(A･G)最大待ち',
          shortLabel: '優等',
          types: ['semi', 'express'],
          stations: [0, 6],
          maxClear: 18, // 9:00
          maxStar3: 18
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_7, stops: [0, 6], segments: SEG_7_NONSTOP, locked: true, lockedDesc: '急行 E1：A発 00:00 → ノンストップ → G着 06:00' }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 12, route: ROUTE_7, stops: [0, 2, 4, 6], segments: SEG_7_CE, dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'S2', type: 'semi',    depA: 24, route: ROUTE_7, stops: [0, 2, 4, 6], segments: SEG_7_CE, dwells: { 2: 0, 4: 0 }, colorOverride: '#047857', lightOverride: '#a7f3d0' }),
        mkTrain({ id: 'S3', type: 'semi',    depA: 42, route: ROUTE_7, stops: [0, 2, 4, 6], segments: SEG_7_CE, dwells: { 2: 0, 4: 0 }, colorOverride: '#16a34a', lightOverride: '#dcfce7' }),
        mkTrain({ id: 'L1', type: 'local',   depA: 4,  route: ROUTE_7, dwells: { 2: 6, 4: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 28, route: ROUTE_7, dwells: { 2: 0, 4: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 40, route: ROUTE_7, dwells: { 2: 0, 4: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：優等4本を約7分半間隔に揃える', body: 'E1＝00:00(固定)に対し、S1＝06:30、S2＝14:30、S3＝22:00 とするとA・G駅の優等待ちが9:00以内に入ります。' },
        { title: 'ヒント 2：★3（13:30以内）の解法例', body: '優等は S1＝06:30、S2＝14:30、S3＝22:00、各停は L1＝08:30(C0:00 / E4:00)、L2＝16:30(C5:30 / E4:00)、L3＝25:00(C4:00 / E5:30) で全駅 13:30 の★3達成です！' }
      ]
    },

    /* ---------- 中級 (6ステージ) ---------- */
    m1_1: {
      id: 'm1_1',
      category: 'intermediate',
      tabLabel: '1-1',
      topDesc: '11駅均等待避',
      title: '中級 1-1（11駅・均等待避）',
      nextStageId: 'm1_2',
      nextLabel: '次へ：中級 1-2（11駅・不均等）へ →',
      caption: '中級1-1：A〜K(11駅) C・F・I待避（各停3・準急1・急行1）',
      stations: STATIONS_11,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 5, 8],
      highlightStations: [0, 2, 5, 8, 10],
      types: ['local', 'semi', 'express'],
      waitConditions: [
        {
          id: 'local_all',
          label: '各停の最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
          maxClear: 28, // 14:00
          maxStar3: 25  // 12:30
        },
        {
          id: 'prio_ak',
          label: '優等(A･K)最大',
          shortLabel: '優等',
          types: ['semi', 'express'],
          stations: [0, 10],
          maxClear: 36, // 18:00
          maxStar3: 36
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_11, stops: [0, 5, 10], segments: SEG_11_F, locked: true, lockedDesc: '急行 E1：A発 00:00 → F(05:00) → K着 10:30' }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 28, route: ROUTE_11, stops: [0, 2, 5, 8, 10], segments: SEG_11_CFI, dwells: { 2: 0, 5: 0, 8: 0 } }),
        mkTrain({ id: 'L1', type: 'local',   depA: 4,  route: ROUTE_11, dwells: { 2: 0, 5: 0, 8: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 24, route: ROUTE_11, dwells: { 2: 0, 5: 0, 8: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 44, route: ROUTE_11, dwells: { 2: 0, 5: 0, 8: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：30:00超えの折り返し実線を確認しよう', body: '11駅区間は各停の所要時間が24分30秒あるため、L2やL3は30:00をまたいで00:00から実線で折り返します。折り返し先でE1に追いつかれないよう待避させましょう。' },
        { title: 'ヒント 2：準急S1は14:00発のままでOK', body: 'E1(00:00固定)とS1(14:00)でA・K駅とも最大17:00（18:00以内）を達成済みです。' },
        { title: 'ヒント 3：★3（12:30以内）の解法例', body: 'S1＝14:00、L1＝02:00(I待避 5:00)、L2＝09:00(C待避 5:00)、L3＝20:00(F待避 5:00) で全駅最大待ち 12:00 の★3達成です！' }
      ]
    },

    m1_2: {
      id: 'm1_2',
      category: 'intermediate',
      tabLabel: '1-2',
      topDesc: '11駅不均等配置',
      title: '中級 1-2（11駅・不均等待避）',
      nextStageId: 'm2_1',
      nextLabel: '次へ：中級 2-1（末端各停化）へ →',
      caption: '中級1-2：A〜K(11駅) B・G・I不均等待避（各停3・準急2）',
      stations: STATIONS_11,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [1, 6, 8],
      highlightStations: [0, 1, 6, 8, 10],
      types: ['local', 'semi'],
      waitConditions: [
        {
          id: 'local_all',
          label: '各停の最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
          maxClear: 29, // 14:30
          maxStar3: 26  // 13:00
        },
        {
          id: 'prio_bgi',
          label: '優等(準急)最大',
          shortLabel: '優等',
          types: ['semi'],
          stations: [0, 1, 6, 8, 10],
          maxClear: 33, // 16:30
          maxStar3: 33
        }
      ],
      initialTrains: [
        mkTrain({ id: 'S1', type: 'semi',  depA: 0,  route: ROUTE_11, stops: [0, 1, 6, 8, 10], segments: SEG_11_BGI, dwells: { 1: 0, 6: 0, 8: 0 } }),
        mkTrain({ id: 'S2', type: 'semi',  depA: 30, route: ROUTE_11, stops: [0, 1, 6, 8, 10], segments: SEG_11_BGI, dwells: { 1: 0, 6: 0, 8: 0 }, colorOverride: '#047857', lightOverride: '#a7f3d0' }),
        mkTrain({ id: 'L1', type: 'local', depA: 4,  route: ROUTE_11, dwells: { 1: 0, 6: 0, 8: 0 } }),
        mkTrain({ id: 'L2', type: 'local', depA: 24, route: ROUTE_11, dwells: { 1: 0, 6: 0, 8: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local', depA: 44, route: ROUTE_11, dwells: { 1: 0, 6: 0, 8: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：B〜G間の長い無待避区間を意識する', body: 'B〜G間は5駅連続で追い越しできません。準急の直後に各停を発車させるとG駅まで逃げ切れます。' },
        { title: 'ヒント 2：★3（13:00以内）の解法例', body: 'S1＝00:00、S2＝15:00、L1＝02:00(待避なし)、L2＝06:00(G待避 4:00)、L3＝19:00(I待避 4:00) で全駅最大待ち 13:00 の★3達成です！' }
      ]
    },

    m2_1: {
      id: 'm2_1',
      category: 'intermediate',
      tabLabel: '2-1',
      topDesc: '準急が末端各停化',
      title: '中級 2-1（優等の末端各停化）',
      nextStageId: 'm2_2',
      nextLabel: '次へ：中級 2-2（区間運転）へ →',
      caption: '中級2-1：準急S1・S2はF駅から各駅停車（各停2・準急2・急行1）',
      stations: STATIONS_11,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 5],
      highlightStations: [0, 2, 5, 10],
      types: ['local', 'semi', 'express'],
      waitConditions: [
        {
          id: 'first_half',
          label: '前半(A〜E)各停',
          shortLabel: '前半',
          types: ['local'],
          stations: [0, 1, 2, 3, 4],
          maxClear: 35, // 17:30
          maxStar3: 35
        },
        {
          id: 'second_half',
          label: '後半(F〜K)各+準',
          shortLabel: '後半',
          types: ['local', 'semi'],
          stations: [5, 6, 7, 8, 9, 10],
          maxClear: 21, // 10:30
          maxStar3: 19  // 9:30
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_11, stops: [0, 5, 10], segments: SEG_11_F_M2, locked: true, lockedDesc: '急行 E1：A発 00:00 → F(05:00) → K着 12:30' }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 16, route: ROUTE_11, stops: [0, 2, 5, 6, 7, 8, 9, 10], segments: SEG_11_ENDLOCAL, dwells: { 2: 0, 5: 0 } }),
        mkTrain({ id: 'S2', type: 'semi',    depA: 44, route: ROUTE_11, stops: [0, 2, 5, 6, 7, 8, 9, 10], segments: SEG_11_ENDLOCAL, dwells: { 2: 0, 5: 0 }, colorOverride: '#047857', lightOverride: '#a7f3d0' }),
        mkTrain({ id: 'L1', type: 'local',   depA: 10, route: ROUTE_11, dwells: { 2: 0, 5: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 42, route: ROUTE_11, dwells: { 2: 0, 5: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' })
      ],
      hints: [
        { title: 'ヒント 1：後半(F〜K)は4本で等間隔を作る', body: 'F駅から先は準急S1・S2も各駅停車になります。L1・L2・S1・S2の4本がF駅を約7分〜9分おきに出るように揃えましょう。' },
        { title: 'ヒント 2：★3（後半9:30以内）の解法例', body: 'S1＝27:00（F待避 4:00）、S2＝13:00、L1＝02:00、L2＝16:00（S1のF待避以外は待避なし）で前半16:00・後半9:00の★3達成です！' }
      ]
    },

    m2_2: {
      id: 'm2_2',
      category: 'intermediate',
      tabLabel: '2-2',
      topDesc: '区間運転を活用',
      title: '中級 2-2（末端各停化＋区間運転）',
      nextStageId: 'm3_1',
      nextLabel: '次へ：中級 3-1（支線分岐）へ →',
      caption: '中級2-2：L3はF駅止まり区間各停（各停2・F止1・準急2・急行1）',
      stations: STATIONS_11,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 5],
      highlightStations: [0, 2, 5, 10],
      types: ['local', 'semi', 'express'],
      waitConditions: [
        {
          id: 'first_half',
          label: '前半(A〜E)各停',
          shortLabel: '前半',
          types: ['local'],
          stations: [0, 1, 2, 3, 4],
          maxClear: 25, // 12:30
          maxStar3: 23  // 11:30
        },
        {
          id: 'second_half',
          label: '後半(F〜K)各+準',
          shortLabel: '後半',
          types: ['local', 'semi'],
          stations: [5, 6, 7, 8, 9, 10],
          maxClear: 21, // 10:30
          maxStar3: 21
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_11, stops: [0, 5, 10], segments: SEG_11_F_M2, locked: true, lockedDesc: '急行 E1：A発 00:00 → F(05:00) → K着 12:30' }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 16, route: ROUTE_11, stops: [0, 2, 5, 6, 7, 8, 9, 10], segments: SEG_11_ENDLOCAL, dwells: { 2: 0, 5: 0 } }),
        mkTrain({ id: 'S2', type: 'semi',    depA: 44, route: ROUTE_11, stops: [0, 2, 5, 6, 7, 8, 9, 10], segments: SEG_11_ENDLOCAL, dwells: { 2: 0, 5: 0 }, colorOverride: '#047857', lightOverride: '#a7f3d0' }),
        mkTrain({ id: 'L1', type: 'local',   depA: 18, route: ROUTE_11, dwells: { 2: 0, 5: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 42, route: ROUTE_11, dwells: { 2: 0, 5: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 54, route: ROUTE_F,  badge: 'F止', dwells: { 2: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' })
      ],
      hints: [
        { title: 'ヒント 1：F止まりのL3で前半の隙間を埋める', body: 'L3はF駅で運行終了します。後半は2-1と同じくL1・L2・S1・S2の4本で組み、L3をL1とL2の広い隙間に差し込みましょう。' },
        { title: 'ヒント 2：★3（前半11:30以内）の解法例', body: 'S1＝09:00、S2＝21:00、L1＝04:30（C待避 5:00）、L2＝16:00（C待避 5:00 / F待避 4:00）、L3(F止)＝24:00（C待避 5:00）で前半11:30・後半10:00の★3達成です！' }
      ]
    },

    m3_1: {
      id: 'm3_1',
      category: 'intermediate',
      tabLabel: '3-1',
      topDesc: '支線分岐を捌く',
      title: '中級 3-1（支線分岐・基本）',
      nextStageId: 'm3_2',
      nextLabel: '次へ：中級 3-2（非対称リズム）へ →',
      caption: '中級3-1：D駅分岐 X-Y-Z支線（本線各2・急1 / 支線直通2）',
      stations: STATIONS_BRANCH,
      hasBranch: true,
      branchFrom: 3, // D駅
      sidingStations: [3],
      highlightStations: [0, 3, 6, 9],
      types: ['local', 'express'],
      waitConditions: [
        {
          id: 'main_end',
          label: '本線末端(E〜G)',
          shortLabel: '本線末',
          types: ['local'],
          stations: [4, 5, 6],
          maxClear: 34, // 17:00
          maxStar3: 32  // 16:00
        },
        {
          id: 'branch_xyz',
          label: '支線(X〜Z)最大',
          shortLabel: '支線',
          types: ['local'],
          stations: [7, 8, 9],
          maxClear: 34, // 17:00
          maxStar3: 32  // 16:00
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_7,  stops: [0, 3, 6], segments: SEG_7_D, dwells: { 3: 0 } }),
        mkTrain({ id: 'L1', type: 'local',   depA: 0,  route: ROUTE_7,  dwells: { 3: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 24, route: ROUTE_7,  dwells: { 3: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 6,  route: ROUTE_BR, badge: '支線', dwells: { 3: 0 }, colorOverride: '#0d9488', lightOverride: '#ccfbf1' }),
        mkTrain({ id: 'L4', type: 'local',   depA: 32, route: ROUTE_BR, badge: '支線', dwells: { 3: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' })
      ],
      hints: [
        { title: 'ヒント 1：A〜D共用区間を綺麗に並べる', body: '本線各停(L1,L2)・支線直通(L3,L4)・本線急行(E1)がA〜Dを共用します。本線各停と支線直通を交互に15分間隔で並べましょう。' },
        { title: 'ヒント 2：★3（両方16:00以内）の解法例', body: 'E1＝00:00、L1＝02:00、L3(支線)＝06:00、L2＝17:00、L4(支線)＝21:00（すべて待避なし）で本線・支線とも15:00均等の★3達成！' }
      ]
    },

    m3_2: {
      id: 'm3_2',
      category: 'intermediate',
      tabLabel: '3-2',
      topDesc: '支線直通と優等',
      title: '中級 3-2（支線分岐・非対称リズム）',
      nextStageId: 'a1',
      nextLabel: '上級編へ：A-1（私鉄オールスター）へ →',
      caption: '中級3-2：支線高頻度×本線急行（本線各2・急2 / 支線直通3）',
      stations: STATIONS_BRANCH,
      hasBranch: true,
      branchFrom: 3, // D駅
      sidingStations: [3],
      highlightStations: [0, 3, 6, 9],
      types: ['local', 'express'],
      waitConditions: [
        {
          id: 'branch_xyz',
          label: '支線(X〜Z)最大',
          shortLabel: '支線',
          types: ['local'],
          stations: [7, 8, 9],
          maxClear: 25, // 12:30
          maxStar3: 23  // 11:30
        },
        {
          id: 'main_end',
          label: '本線末端(E〜G)',
          shortLabel: '本線末',
          types: ['local'],
          stations: [4, 5, 6],
          maxClear: 34, // 17:00
          maxStar3: 34
        },
        {
          id: 'exp_ag',
          label: '急行(A･G)最大',
          shortLabel: '急行',
          types: ['express'],
          stations: [0, 6],
          maxClear: 33, // 16:30
          maxStar3: 33
        }
      ],
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_7,  stops: [0, 3, 6], segments: SEG_7_D, dwells: { 3: 0 } }),
        mkTrain({ id: 'E2', type: 'express', depA: 30, route: ROUTE_7,  stops: [0, 3, 6], segments: SEG_7_D, dwells: { 3: 0 }, colorOverride: '#b91c1c', lightOverride: '#fecaca' }),
        mkTrain({ id: 'L1', type: 'local',   depA: 4,  route: ROUTE_7,  dwells: { 3: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 34, route: ROUTE_7,  dwells: { 3: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 10, route: ROUTE_BR, badge: '支線', dwells: { 3: 0 }, colorOverride: '#0d9488', lightOverride: '#ccfbf1' }),
        mkTrain({ id: 'L4', type: 'local',   depA: 22, route: ROUTE_BR, badge: '支線', dwells: { 3: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L5', type: 'local',   depA: 46, route: ROUTE_BR, badge: '支線', dwells: { 3: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：支線直通もD駅待避線を使える！', body: '急行2本(約15分間隔)と支線直通3本(約10分間隔)が共用区間A〜Dで交錯します。L4をD駅で待避させてE2をやり過ごすと、支線X〜Zの間隔が綺麗に揃います！' },
        { title: 'ヒント 2：★3（支線11:30以内）の解法例', body: 'E1＝00:00、E2＝16:00、L1＝02:00、L2＝18:00、支線は L3＝04:30、L4＝10:30（D待避 4:30）、L5＝24:30 で支線最大10:30の★3達成です！' }
      ]
    },

    /* ---------- 上級 (4ステージ) ---------- */
    a1: {
      id: 'a1',
      category: 'advanced',
      cycle: 60,
      tabLabel: 'A-1',
      topDesc: '12駅・緩急接続',
      title: '上級 A-1（私鉄オールスター）',
      nextStageId: 'a2',
      nextLabel: '次へ：上級 A-2（4種別過密）へ →',
      caption: '上級A-1：A〜I＋支線X〜Z（C・F・H待避 / 緩急接続2回で★3）',
      stations: STATIONS_ADV_A,
      hasBranch: true,
      mainStationCount: 9,
      branchStartIdx: 9,
      branchFrom: 3, // D駅
      sidingStations: [2, 5, 7],
      freightOnlySidings: [],
      highlightStations: [0, 2, 5, 7, 8, 11],
      types: ['local', 'semi', 'express'],
      waitConditions: [
        {
          id: 'front_ac',
          label: '前半各停(A〜C)',
          shortLabel: '前半',
          types: ['local'],
          stations: [0, 1, 2],
          maxClear: 18, // 9:00
          maxStar3: 18
        },
        {
          id: 'mid_e',
          label: '中盤各停(E)',
          shortLabel: '中盤',
          types: ['local'],
          stations: [4],
          maxClear: 28, // 14:00
          maxStar3: 28
        },
        {
          id: 'back_gi',
          label: '後半(G〜I)各+準',
          shortLabel: '後半',
          types: ['local', 'semi'],
          stations: [6, 7, 8],
          maxClear: 28, // 14:00
          maxStar3: 28
        },
        {
          id: 'branch_xyz',
          label: '支線(X〜Z)最大',
          shortLabel: '支線',
          types: ['local'],
          stations: [9, 10, 11],
          maxClear: 34, // 17:00
          maxStar3: 34
        },
        {
          id: 'prio_acfi',
          label: '優等(A･C･F･I)',
          shortLabel: '優等',
          types: ['semi', 'express'],
          stations: [0, 2, 5, 8],
          maxClear: 36, // 18:00
          maxStar3: 36
        }
      ],
      transferRule: {
        stations: [2, 5],
        minCount: 2,
        label: 'C・F駅での緩急接続（2回以上）'
      },
      initialTrains: [
        mkTrain({ id: 'E1', type: 'express', depA: 0,  route: ROUTE_ADV_A_MAIN, stops: [0, 2, 5, 8],          segments: SEG_ADV_A_E1, dwells: { 2: 0, 5: 0 } }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 30, route: ROUTE_ADV_A_MAIN, stops: [0, 2, 3, 5, 6, 7, 8], segments: SEG_ADV_A_S1, dwells: { 2: 0, 5: 0, 7: 0 } }),
        mkTrain({ id: 'L1', type: 'local',   depA: 2,  route: ROUTE_ADV_A_MAIN, dwells: { 2: 0, 5: 0, 7: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 34, route: ROUTE_ADV_A_MAIN, dwells: { 2: 0, 5: 0, 7: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 18, route: ROUTE_F,          badge: 'F止',  dwells: { 2: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'B1', type: 'local',   depA: 10, route: ROUTE_ADV_A_BR,   badge: '支線', dwells: { 2: 0 }, colorOverride: '#0d9488', lightOverride: '#ccfbf1' }),
        mkTrain({ id: 'B2', type: 'local',   depA: 42, route: ROUTE_ADV_A_BR,   badge: '支線', dwells: { 2: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：優等の間隔と末端各停化を両立する', body: 'S1はF駅から各停になるため、I駅まで30マスかかります。E1＝00:00に対してS1＝12:30頃にするとA・C・F・I駅の優等間隔がすべて18:00以内に収まります。' },
        { title: 'ヒント 2：C・F駅で緩急接続「乗」を2回以上作る', body: 'C駅またはF駅で、下位列車が到着してから0:30〜4:00後に上位列車（準急・急行）が発車すると「乗」マークが付きます（H駅は対象外）。' },
        { title: 'ヒント 3：★3の解法例', body: 'E1＝00:00、S1＝12:30、L1＝02:00、L2＝14:30（F待避 3:30）、L3(F止)＝16:30（C待避 4:00）、B1＝07:30、B2＝24:30 で全条件達成＋C駅接続2回の★3です！' }
      ]
    },

    a2: {
      id: 'a2',
      category: 'advanced',
      cycle: 60,
      tabLabel: 'A-2',
      topDesc: '4種別過密ダイヤ',
      title: '上級 A-2（4種別過密ターミナル）',
      nextStageId: 'b_1',
      nextLabel: '次へ：上級 B-1（汽車ダイヤ60分）へ →',
      caption: '上級A-2：快急R1(固定)登場（F駅R1乗継＋緩急接続3回以上で★3）',
      stations: STATIONS_ADV_A,
      hasBranch: true,
      mainStationCount: 9,
      branchStartIdx: 9,
      branchFrom: 3, // D駅
      sidingStations: [2, 5, 7],
      freightOnlySidings: [],
      highlightStations: [0, 2, 5, 7, 8, 11],
      types: ['local', 'semi', 'express', 'rapid'],
      waitConditions: [
        {
          id: 'front_ac',
          label: '前半各停(A〜C)',
          shortLabel: '前半',
          types: ['local'],
          stations: [0, 1, 2],
          maxClear: 19, // 9:30
          maxStar3: 19
        },
        {
          id: 'mid_e',
          label: '中盤各停(E)',
          shortLabel: '中盤',
          types: ['local'],
          stations: [4],
          maxClear: 30, // 15:00
          maxStar3: 30
        },
        {
          id: 'back_gi',
          label: '後半(G〜I)各+準',
          shortLabel: '後半',
          types: ['local', 'semi'],
          stations: [6, 7, 8],
          maxClear: 30, // 15:00
          maxStar3: 30
        },
        {
          id: 'branch_xyz',
          label: '支線(X〜Z)最大',
          shortLabel: '支線',
          types: ['local'],
          stations: [9, 10, 11],
          maxClear: 35, // 17:30
          maxStar3: 35
        },
        {
          id: 'prio_afi',
          label: '優等(A･F･I)最大',
          shortLabel: '優等',
          types: ['semi', 'express', 'rapid'],
          stations: [0, 5, 8],
          maxClear: 26, // 13:00
          maxStar3: 26
        }
      ],
      transferRule: {
        stations: [2, 5],
        minCount: 3,
        requireTrainAt: { trainId: 'R1', stationIdx: 5 },
        label: 'F駅での快急R1乗継を含む緩急接続（3回以上）'
      },
      initialTrains: [
        mkTrain({ id: 'R1', type: 'rapid',   depA: 0,  route: ROUTE_ADV_A_MAIN, stops: [0, 5, 8],             segments: SEG_ADV_A_R1, locked: true, lockedDesc: '快急 R1：A発 00:00 → F(04:30〜05:00) → I着 08:30' }),
        mkTrain({ id: 'E1', type: 'express', depA: 20, route: ROUTE_ADV_A_MAIN, stops: [0, 2, 5, 8],          segments: SEG_ADV_A_E1, dwells: { 2: 0, 5: 0 } }),
        mkTrain({ id: 'S1', type: 'semi',    depA: 36, route: ROUTE_ADV_A_MAIN, stops: [0, 2, 3, 5, 6, 7, 8], segments: SEG_ADV_A_S1, dwells: { 2: 0, 5: 0, 7: 0 } }),
        mkTrain({ id: 'L1', type: 'local',   depA: 4,  route: ROUTE_ADV_A_MAIN, dwells: { 2: 0, 5: 0, 7: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 40, route: ROUTE_ADV_A_MAIN, dwells: { 2: 0, 5: 0, 7: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'L3', type: 'local',   depA: 14, route: ROUTE_F,          badge: 'F止',  dwells: { 2: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'B1', type: 'local',   depA: 26, route: ROUTE_ADV_A_BR,   badge: '支線', dwells: { 2: 0 }, colorOverride: '#0d9488', lightOverride: '#ccfbf1' }),
        mkTrain({ id: 'B2', type: 'local',   depA: 50, route: ROUTE_ADV_A_BR,   badge: '支線', dwells: { 2: 0 }, colorOverride: '#0369a1', lightOverride: '#bae6fd' })
      ],
      hints: [
        { title: 'ヒント 1：固定快急R1とE1・S1でA・F・Iを13:00以内に', body: 'R1＝00:00固定（F発 05:00 / I着 08:30）に対し、E1＝11:00、S1＝17:30に置くと、A・F・I駅の優等最大待ちがちょうど13:00になります。' },
        { title: 'ヒント 2：F駅でR1に連絡する各停を作る', body: 'R1は05:00（10マス）にF駅を発車します。前周期から走るL2をF駅で待避させ、R1の発車0:30〜4:00前にF駅へ到着させると金色の「乗」が成立します！' },
        { title: 'ヒント 3：★3の解法例', body: 'E1＝11:00、S1＝17:30、L1＝02:30（F待避 5:00）、L2＝19:30（F待避 5:00）、L3(F止)＝06:00（C待避 5:00）、B1＝13:00、B2＝24:00（C待避 5:00）で★3達成です！' }
      ]
    },

    b_1: {
      id: 'b_1',
      category: 'advanced',
      cycle: 120,
      tabLabel: 'B-1',
      topDesc: '60分幹線と貨物',
      title: '上級 B-1（幹線基本ダイヤ）',
      nextStageId: 'b_2',
      nextLabel: '次へ：上級 B-2（臨時特急運転）へ →',
      caption: '上級B-1：60分サイクル A〜J（旅客待避 D・G / 貨物専用中線 C・F・I）',
      stations: STATIONS_ADV_B,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 3, 5, 6, 8],
      freightOnlySidings: [2, 5, 8],
      highlightStations: [0, 3, 5, 6, 9],
      types: ['local', 'express', 'freight'],
      typeLabels: { local: '鈍行', express: '特急', freight: '貨物' },
      waitConditions: [
        {
          id: 'exp_aj',
          label: '特急(A･J)最大待ち',
          shortLabel: '特急',
          types: ['express'],
          stations: [0, 9],
          maxClear: 70, // 35:00
          maxStar3: 70
        },
        {
          id: 'loc_ae',
          label: '鈍行(A〜E)最大待ち',
          shortLabel: '鈍行',
          types: ['local'],
          stations: [0, 1, 2, 3, 4],
          maxClear: 90, // 45:00
          maxStar3: 90
        },
        {
          id: 'fr_a',
          label: '貨物(A発)間隔',
          shortLabel: '貨物発',
          types: ['freight'],
          stations: [0],
          maxClear: 80, // 40:00
          maxStar3: 80
        }
      ],
      durationConditions: [
        {
          id: 'freight_dur',
          label: '貨物所要時間',
          shortLabel: '貨物所要',
          types: ['freight'],
          maxClear: 106, // 53:00
          maxStar3: 100, // 50:00
          star3Only: false
        },
        {
          id: 'l1_dur',
          label: '鈍行L1所要時間',
          shortLabel: 'L1所要',
          trainIds: ['L1'],
          maxClear: 999,
          maxStar3: 72, // 36:00
          star3Only: true
        }
      ],
      initialTrains: [
        mkTrain({ id: 'T1', type: 'express', depA: 0,  route: ROUTE_ADV_B, stops: [0, 9],          segments: SEG_ADV_B_T1, locked: true, lockedDesc: '速達特急 T1：A発 00:00 → ノンストップ → J着 13:30' }),
        mkTrain({ id: 'T2', type: 'express', depA: 60, route: ROUTE_ADV_B, stops: [0, 2, 4, 6, 9], segments: SEG_ADV_B_T2, dwells: { 6: 0 } }),
        mkTrain({ id: 'L1', type: 'local',   depA: 4,  route: ROUTE_ADV_B, segments: makeLocalSegments(ROUTE_ADV_B, 6), dwells: { 3: 0, 6: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 64, route: ROUTE_F, badge: 'F止', segments: makeLocalSegments(ROUTE_F, 6), dwells: { 3: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'F1', type: 'freight', depA: 14, route: ROUTE_ADV_B, stops: [0, 9], segments: makeLocalSegments(ROUTE_ADV_B, 9), dwells: { 2: 0, 3: 0, 5: 0, 6: 0, 8: 0 } }),
        mkTrain({ id: 'F2', type: 'freight', depA: 74, route: ROUTE_ADV_B, stops: [0, 9], segments: makeLocalSegments(ROUTE_ADV_B, 9), dwells: { 2: 0, 3: 0, 5: 0, 6: 0, 8: 0 }, colorOverride: '#92400e', lightOverride: '#fde68a' })
      ],
      hints: [
        { title: 'ヒント 1：貨物の長編成待避は最低6:00（進入3:00＋進出3:00）', body: '貨物列車は編成が長いため、待避する場合は6:00以上（前後通過列車との間隔3:00以上）が必要です。C・F・I駅は貨物専用中線、D・G駅は共用可です。' },
        { title: 'ヒント 2：T2は3駅停車で所要19:00（寝かせたスジ）', body: 'ノンストップT1(13:30)よりT2(19:00)は停車駅の分だけ遅いため、T2＝28:00頃に置くとA・J駅の特急間隔が均等になり貨物を避けやすくなります。' },
        { title: 'ヒント 3：★3の解法例', body: 'T2＝28:00、L1＝02:00（待避なし）、L2(F止)＝30:00、F1＝06:00（I待避 7:00）、F2＝36:00（G待避 9:00）で貨物所要49:30・L1所要31:00の★3達成です！' }
      ]
    },

    b_2: {
      id: 'b_2',
      category: 'advanced',
      cycle: 120,
      tabLabel: 'B-2',
      topDesc: '臨時特急4本捌き',
      title: '上級 B-2（多客期・臨時特急運転）',
      nextStageId: 'ma1',
      nextLabel: '達人編へ：A-1（終着駅の交差）へ →',
      caption: '上級B-2：特急4本(15分間隔)×鈍行2本×貨物2本の超過密60分ダイヤ',
      stations: STATIONS_ADV_B,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 3, 5, 6, 8],
      freightOnlySidings: [2, 5, 8],
      highlightStations: [0, 3, 5, 6, 9],
      types: ['local', 'express', 'freight'],
      typeLabels: { local: '鈍行', express: '特急', freight: '貨物' },
      waitConditions: [
        {
          id: 'exp_aj',
          label: '特急(A･J)最大待ち',
          shortLabel: '特急',
          types: ['express'],
          stations: [0, 9],
          maxClear: 40, // 20:00
          maxStar3: 40
        },
        {
          id: 'loc_ae',
          label: '鈍行(A〜E)最大待ち',
          shortLabel: '鈍行',
          types: ['local'],
          stations: [0, 1, 2, 3, 4],
          maxClear: 90, // 45:00
          maxStar3: 90
        },
        {
          id: 'fr_a',
          label: '貨物(A発)間隔',
          shortLabel: '貨物発',
          types: ['freight'],
          stations: [0],
          maxClear: 80, // 40:00
          maxStar3: 80
        }
      ],
      durationConditions: [
        {
          id: 'freight_dur',
          label: '貨物所要時間',
          shortLabel: '貨物所要',
          types: ['freight'],
          maxClear: 118, // 59:00
          maxStar3: 112, // 56:00
          star3Only: false
        },
        {
          id: 'l1_dur',
          label: '鈍行L1所要時間',
          shortLabel: 'L1所要',
          trainIds: ['L1'],
          maxClear: 999,
          maxStar3: 78, // 39:00
          star3Only: true
        }
      ],
      initialTrains: [
        mkTrain({ id: 'T1', type: 'express', depA: 0,  route: ROUTE_ADV_B, stops: [0, 9],          segments: SEG_ADV_B_T1, locked: true, lockedDesc: '速達特急 T1：A発 00:00 → ノンストップ → J着 13:30' }),
        mkTrain({ id: 'T3', type: 'express', depA: 30, route: ROUTE_ADV_B, stops: [0, 4, 9],       segments: SEG_ADV_B_T3, badge: '臨', dwells: {}, colorOverride: '#ef4444', lightOverride: '#fee2e2' }),
        mkTrain({ id: 'T2', type: 'express', depA: 60, route: ROUTE_ADV_B, stops: [0, 2, 4, 6, 9], segments: SEG_ADV_B_T2, dwells: { 6: 0 }, colorOverride: '#b91c1c', lightOverride: '#fecaca' }),
        mkTrain({ id: 'T4', type: 'express', depA: 90, route: ROUTE_ADV_B, stops: [0, 4, 6, 9],    segments: SEG_ADV_B_T4, badge: '臨', dwells: { 6: 0 }, colorOverride: '#991b1b', lightOverride: '#fecaca' }),
        mkTrain({ id: 'L1', type: 'local',   depA: 4,  route: ROUTE_ADV_B, segments: makeLocalSegments(ROUTE_ADV_B, 6), dwells: { 3: 0, 6: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   depA: 34, route: ROUTE_F, badge: 'F止', segments: makeLocalSegments(ROUTE_F, 6), dwells: { 3: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'F1', type: 'freight', depA: 10, route: ROUTE_ADV_B, stops: [0, 9], segments: makeLocalSegments(ROUTE_ADV_B, 9), dwells: { 2: 0, 3: 0, 5: 0, 6: 0, 8: 0 } }),
        mkTrain({ id: 'F2', type: 'freight', depA: 70, route: ROUTE_ADV_B, stops: [0, 9], segments: makeLocalSegments(ROUTE_ADV_B, 9), dwells: { 2: 0, 3: 0, 5: 0, 6: 0, 8: 0 }, colorOverride: '#92400e', lightOverride: '#fde68a' })
      ],
      hints: [
        { title: 'ヒント 1：停車駅数に応じた特急4本のスジ差を活用する', body: '無停車T1(13:30)＜1駅停車T3(15:00)＜2駅停車T4(17:00)＜3駅停車T2(19:00)と速度差があるため、T2＝28:00・T4＝44:00頃に微調整するとJ駅間隔が揃います。' },
        { title: 'ヒント 2：貨物は各6:00（進入3:00＋進出3:00）以上の2段待避', body: '15分間隔の特急を捌くため、貨物F1・F2はD駅やG駅でそれぞれ6:00以上の待避を2回入れて所要56:00以内を目指しましょう。' },
        { title: 'ヒント 3：★3の解法例', body: 'T1＝00:00(固定)、T3＝15:00、T2＝28:00、T4＝44:00、L1＝52:00（D待避 5:00）、L2(F止)＝18:00、F1＝03:00（D7:00 / G8:00）、F2＝32:00（D7:00 / G6:00）で★3達成です！' }
      ]
    },

    /* ---------- 達人 (4ステージ) ---------- */
    ma1: {
      id: 'ma1',
      category: 'master',
      cycle: 40,
      bidirectional: true,
      tabLabel: 'A-1',
      topDesc: '終端交差と7編成',
      title: '達人 A-1（終着駅の交差と車両運用）',
      nextStageId: 'ma2',
      nextLabel: '次へ：達人 A-2（支線平面交差）へ →',
      caption: '達人A-1：20分周期 上下8本（G駅平面交差 / 7編成以下＋D乗換2回で★3）',
      stations: STATIONS_7,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [3],
      highlightStations: [0, 3, 6],
      types: ['local', 'express'],
      crossPoints: [
        { stationIdx: 6, kind: 'terminal', margin: CROSS_MARGIN }
      ],
      fleetRule: {
        terminals: [0, 6],
        minTurnaround: TURNAROUND_MIN,
        maxClear: 8,
        maxStar3: 7
      },
      waitConditions: [
        {
          id: 'local_all',
          label: '各停最大待ち',
          shortLabel: '各停',
          types: ['local'],
          stations: [0, 1, 2, 3, 4, 5, 6],
          maxClear: 25, // 12:30
          maxStar3: 25
        },
        {
          id: 'exp_adg',
          label: '急行(A･D･G)',
          shortLabel: '急行',
          types: ['express'],
          stations: [0, 3, 6],
          maxClear: 23, // 11:30
          maxStar3: 23
        }
      ],
      transferRule: {
        stations: [3],
        minCount: 2,
        label: 'D駅での緩急接続（上下計2回以上）'
      },
      initialTrains: [
        mkTrain({ id: 'E1',  type: 'express', dir: 'down', depA: 0,  route: ROUTE_7,    stops: [0, 3, 6], segments: SEG_7_D,    dwells: { 3: 0 } }),
        mkTrain({ id: 'E2',  type: 'express', dir: 'down', depA: 20, route: ROUTE_7,    stops: [0, 3, 6], segments: SEG_7_D,    dwells: { 3: 0 }, colorOverride: '#b91c1c', lightOverride: '#fecaca' }),
        mkTrain({ id: 'L1',  type: 'local',   dir: 'down', depA: 4,  route: ROUTE_7,    dwells: { 3: 0 } }),
        mkTrain({ id: 'L2',  type: 'local',   dir: 'down', depA: 24, route: ROUTE_7,    dwells: { 3: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'UE1', type: 'express', dir: 'up',   depA: 16, route: ROUTE_7_UP, stops: [6, 3, 0], segments: SEG_7_D_UP, dwells: { 3: 0 }, colorOverride: '#ea580c', lightOverride: '#ffedd5' }),
        mkTrain({ id: 'UE2', type: 'express', dir: 'up',   depA: 36, route: ROUTE_7_UP, stops: [6, 3, 0], segments: SEG_7_D_UP, dwells: { 3: 0 }, colorOverride: '#c2410c', lightOverride: '#fed7aa' }),
        mkTrain({ id: 'U1',  type: 'local',   dir: 'up',   depA: 0,  route: ROUTE_7_UP, dwells: { 3: 0 }, colorOverride: '#0d9488', lightOverride: '#ccfbf1' }),
        mkTrain({ id: 'U2',  type: 'local',   dir: 'up',   depA: 20, route: ROUTE_7_UP, dwells: { 3: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' })
      ],
      hints: [
        { title: 'ヒント 1：G駅渡り線の平面交差（1:30以上）を避ける', body: '下り列車がG駅に到着する時刻と、上り列車がG駅を発車する時刻が1:30未満だと平面交差違反になります。上りフィルタで見やすくして調整しましょう。' },
        { title: 'ヒント 2：7編成運用＆D駅緩急接続のコツ', body: '各停をD駅で4:00待避させて急行と緩急接続させつつ、A・G駅の折り返し待ち（最小3:00）を詰めると8編成から7編成へ削減できます！' },
        { title: 'ヒント 3：★3の解法例', body: '下り：E1＝00:00、E2＝08:30、L1＝03:30(D待避4:00)、L2＝15:00(D待避4:00) ／ 上り(G発)：UE1＝03:30、UE2＝12:00、U1＝07:00(D待避4:00)、U2＝18:30(D待避4:00) で7編成★3達成です！' }
      ]
    },

    ma2: {
      id: 'ma2',
      category: 'master',
      cycle: 40,
      bidirectional: true,
      tabLabel: 'A-2',
      topDesc: '支線交差と7編成',
      title: '達人 A-2（支線平面交差・3種別運用）',
      nextStageId: 'mb1',
      nextLabel: '次へ：達人 B-1（全単線・交換駅）へ →',
      caption: '達人A-2：20分周期（D支線交差＆G終端交差 / 7編成以下＋接続3回で★3）',
      stations: STATIONS_MA2,
      hasBranch: true,
      mainStationCount: 7,
      branchStartIdx: 7,
      branchFrom: 3, // D駅
      sidingStations: [2, 4],
      highlightStations: [0, 2, 3, 4, 6, 8],
      types: ['local', 'semi', 'express'],
      crossPoints: [
        { stationIdx: 6, kind: 'terminal', margin: CROSS_MARGIN },
        { stationIdx: 3, kind: 'branch',   margin: CROSS_MARGIN }
      ],
      fleetRule: {
        terminals: [0, 6, 8],
        minTurnaround: TURNAROUND_MIN,
        maxClear: 8,
        maxStar3: 7
      },
      waitConditions: [
        {
          id: 'front_ac',
          label: '前半(A･C)最大待ち',
          shortLabel: '前半',
          types: ['local', 'semi', 'express'],
          stations: [0, 2],
          maxClear: 16, // 8:00
          maxStar3: 16
        },
        {
          id: 'back_eg',
          label: '後半(E〜G)各+準',
          shortLabel: '後半',
          types: ['local', 'semi'],
          stations: [4, 5, 6],
          maxClear: 25, // 12:30
          maxStar3: 25
        },
        {
          id: 'prio_aceg',
          label: '優等(A･C･E･G)',
          shortLabel: '優等',
          types: ['semi', 'express'],
          stations: [0, 2, 4, 6],
          maxClear: 24, // 12:00
          maxStar3: 24
        }
      ],
      transferRule: {
        stations: [2, 4],
        minCount: 3,
        label: 'C・E駅での緩急接続（上下計3回以上）'
      },
      initialTrains: [
        mkTrain({ id: 'E1',  type: 'express', dir: 'down', depA: 0,  route: ROUTE_7,        stops: [0, 2, 4, 6],    segments: SEG_7_CE,    dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'S1',  type: 'semi',    dir: 'down', depA: 20, route: ROUTE_7,        stops: [0, 2, 3, 4, 5, 6], segments: SEG_MA2_S_D, dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'L1',  type: 'local',   dir: 'down', depA: 4,  route: ROUTE_7,        dwells: { 2: 0, 4: 0 } }),
        mkTrain({ id: 'B1',  type: 'local',   dir: 'down', depA: 10, route: ROUTE_MA2_BR_D, badge: '支線', dwells: { 2: 0 }, colorOverride: '#0d9488', lightOverride: '#ccfbf1' }),
        mkTrain({ id: 'UE1', type: 'express', dir: 'up',   depA: 0,  route: ROUTE_7_UP,     stops: [6, 4, 2, 0],    segments: SEG_7_CE_UP, dwells: { 2: 0, 4: 0 }, colorOverride: '#ea580c', lightOverride: '#ffedd5' }),
        mkTrain({ id: 'US1', type: 'semi',    dir: 'up',   depA: 20, route: ROUTE_7_UP,     stops: [6, 5, 4, 3, 2, 0], segments: SEG_MA2_S_U, dwells: { 2: 0, 4: 0 }, colorOverride: '#16a34a', lightOverride: '#dcfce7' }),
        mkTrain({ id: 'UL1', type: 'local',   dir: 'up',   depA: 4,  route: ROUTE_7_UP,     dwells: { 2: 0, 4: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'UB1', type: 'local',   dir: 'up',   depA: 12, route: ROUTE_MA2_BR_U, badge: '支線', dwells: { 2: 0 }, colorOverride: '#0ea5e9', lightOverride: '#e0f2fe' })
      ],
      hints: [
        { title: 'ヒント 1：D駅での上り支線→下り本線平面交差に注意', body: '上り支線直通UB1のD駅到着と、下り本線列車（L1・S1・E1）のD駅発車が1:30以上離れるようにタイミングをずらしましょう。' },
        { title: 'ヒント 2：Y駅の折り返しとE・C駅での緩急接続', body: 'B1のY着とUB1のY発を3:00〜5:00程度で繋ぐと7編成化がぐっと近づきます。L1・UL1はE駅で4:30待避させましょう。' },
        { title: 'ヒント 3：★3の解法例', body: '下り：E1＝00:00、S1＝09:00、L1＝14:00(E待避4:30)、B1＝03:00 ／ 上り：UE1＝16:00(G発)、US1＝04:00(G発)、UL1＝11:30(G発・E待避4:30)、UB1＝04:00(Y発・C待避4:00) で7編成・接続4回の★3達成です！' }
      ]
    },

    mb1: {
      id: 'mb1',
      category: 'master',
      cycle: 120,
      bidirectional: true,
      tabLabel: 'B-1',
      topDesc: '全単線と交換駅',
      title: '達人 B-1（全単線・最速特急と交換駅）',
      nextStageId: 'mb2',
      nextLabel: '次へ：達人 B-2（複線・単線混合）へ →',
      caption: '達人B-1：60分周期 全7区間単線（棒線 B・F / 交換 D・G / 中線 C・E）',
      stations: STATIONS_MB1,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [2, 3, 4, 6],
      trackTypes: ['single', 'single', 'single', 'single', 'single', 'single', 'single'],
      stationTypes: ['terminal', 'plain', 'sharedSiding', 'exchange', 'sharedSiding', 'plain', 'exchange', 'terminal'],
      highlightStations: [0, 2, 3, 4, 6, 7],
      types: ['local', 'express', 'freight'],
      typeLabels: { local: '鈍行', express: '特急', freight: '貨物' },
      waitConditions: [],
      durationConditions: [
        {
          id: 'local_dur',
          label: '鈍行所要時間',
          shortLabel: '鈍行所要',
          types: ['local'],
          maxClear: 84, // 42:00
          maxStar3: 72, // 36:00
          star3Only: false
        },
        {
          id: 'freight_dur',
          label: '貨物所要時間',
          shortLabel: '貨物所要',
          types: ['freight'],
          maxClear: 104, // 52:00
          maxStar3: 92,  // 46:00
          star3Only: false
        }
      ],
      initialTrains: [
        mkTrain({ id: 'T1', type: 'express', dir: 'down', depA: 0,  route: ROUTE_MB1_D, stops: [0, 7], segments: [{ from: 0, to: 7, run: 28 }], noSiding: true, locked: true, lockedDesc: '最速特急 T1：A発 00:00 → 無停車 → H着 14:00（途中待避不可）' }),
        mkTrain({ id: 'T2', type: 'express', dir: 'up',   depA: 60, route: ROUTE_MB1_U, stops: [7, 0], segments: [{ from: 7, to: 0, run: 28 }], noSiding: true, colorOverride: '#ea580c', lightOverride: '#ffedd5' }),
        mkTrain({ id: 'L1', type: 'local',   dir: 'down', depA: 4,  route: ROUTE_MB1_D, segments: makeLocalSegments(ROUTE_MB1_D, 7), dwells: { 2: 0, 3: 0, 4: 0, 6: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   dir: 'up',   depA: 64, route: ROUTE_MB1_U, segments: makeLocalSegments(ROUTE_MB1_U, 7), dwells: { 2: 0, 3: 0, 4: 0, 6: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'F1', type: 'freight', dir: 'down', depA: 20, route: ROUTE_MB1_D, stops: [0, 7], segments: makeLocalSegments(ROUTE_MB1_D, 10), dwells: { 2: 0, 3: 0, 4: 0, 6: 0 } }),
        mkTrain({ id: 'F2', type: 'freight', dir: 'up',   depA: 80, route: ROUTE_MB1_U, stops: [7, 0], segments: makeLocalSegments(ROUTE_MB1_U, 10), dwells: { 2: 0, 3: 0, 4: 0, 6: 0 }, colorOverride: '#92400e', lightOverride: '#fde68a' })
      ],
      hints: [
        { title: 'ヒント 1：棒線駅（B・F）を避け、特急の走らない時間帯を作る', body: '最速特急T1・T2は途中停車・待避が一切できません。T2を15:00（H発）に置くと、後半30:00〜60:00が大きく空いて鈍行や貨物が通りやすくなります！' },
        { title: 'ヒント 2：貨物は待避6:00以上＆共用中線（C・E）の重複禁止', body: '長編成の貨物列車を待避させる場合は最低6:00（進入3:00＋進出3:00）が必要です。F1はC中線、L2とF2はE中線で時間をずらして待避させましょう。' },
        { title: 'ヒント 3：★3の解法例', body: 'T1＝00:00(固定)、T2＝15:00(H発)、L1＝30:00(D2:00 / G4:00)、L2＝53:00(H発・E4:00)、F1＝06:00(C10:00)、F2＝17:00(H発・E6:00) で★3達成です！' }
      ]
    },

    mb2: {
      id: 'mb2',
      category: 'master',
      cycle: 120,
      bidirectional: true,
      tabLabel: 'B-2',
      topDesc: '単複混在と共用線',
      title: '達人 B-2（複線・単線混合幹線）',
      nextStageId: null,
      nextLabel: '',
      caption: '達人B-2：60分周期 部分複線（C〜E・G〜H複線 / 上下8本動的交換）',
      stations: STATIONS_MB2,
      hasBranch: false,
      branchFrom: null,
      sidingStations: [1, 2, 4, 5, 6],
      trackTypes: ['single', 'single', 'double', 'double', 'single', 'single', 'double', 'single'],
      stationTypes: ['terminal', 'exchange', 'sharedSiding', 'double', 'sharedSiding', 'exchange', 'sharedSiding', 'double', 'terminal'],
      highlightStations: [0, 2, 4, 6, 8],
      types: ['local', 'express', 'freight'],
      typeLabels: { local: '鈍行', express: '特急', freight: '貨物' },
      waitConditions: [
        {
          id: 'exp_ai',
          label: '特急(A･I)最大待ち',
          shortLabel: '特急',
          types: ['express'],
          stations: [0, 8],
          maxClear: 70, // 35:00
          maxStar3: 70
        }
      ],
      durationConditions: [
        {
          id: 'local_dur',
          label: '鈍行所要時間',
          shortLabel: '鈍行所要',
          types: ['local'],
          maxClear: 92, // 46:00
          maxStar3: 80, // 40:00
          star3Only: false
        },
        {
          id: 'freight_dur',
          label: '貨物所要時間',
          shortLabel: '貨物所要',
          types: ['freight'],
          maxClear: 112, // 56:00
          maxStar3: 100, // 50:00
          star3Only: false
        },
        {
          id: 'exp34_dur',
          label: '特急(T3,T4)所要',
          shortLabel: 'T3/4所要',
          trainIds: ['T3', 'T4'],
          maxClear: 999,
          maxStar3: 37, // 基本33 + 待避4(2:00)以内
          star3Only: true
        }
      ],
      initialTrains: [
        mkTrain({ id: 'T1', type: 'express', dir: 'down', depA: 0,  route: ROUTE_MB2_D, stops: [0, 8],    segments: [{ from: 0, to: 8, run: 32 }], noSiding: true, locked: true, lockedDesc: '速達特急 T1：A発 00:00 → 無停車 → I着 16:00（途中待避不可）' }),
        mkTrain({ id: 'T3', type: 'express', dir: 'down', depA: 60, route: ROUTE_MB2_D, stops: [0, 4, 8], segments: [{ from: 0, to: 4, run: 16 }, { from: 4, to: 8, run: 16 }], dwells: { 4: 0 }, colorOverride: '#ef4444', lightOverride: '#fee2e2' }),
        mkTrain({ id: 'T2', type: 'express', dir: 'up',   depA: 30, route: ROUTE_MB2_U, stops: [8, 0],    segments: [{ from: 8, to: 0, run: 32 }], noSiding: true, colorOverride: '#ea580c', lightOverride: '#ffedd5' }),
        mkTrain({ id: 'T4', type: 'express', dir: 'up',   depA: 90, route: ROUTE_MB2_U, stops: [8, 4, 0], segments: [{ from: 8, to: 4, run: 16 }, { from: 4, to: 0, run: 16 }], dwells: { 4: 0 }, colorOverride: '#c2410c', lightOverride: '#fed7aa' }),
        mkTrain({ id: 'L1', type: 'local',   dir: 'down', depA: 4,  route: ROUTE_MB2_D, segments: makeLocalSegments(ROUTE_MB2_D, 7), dwells: { 1: 0, 2: 0, 4: 0, 5: 0, 6: 0 } }),
        mkTrain({ id: 'L2', type: 'local',   dir: 'up',   depA: 64, route: ROUTE_MB2_U, segments: makeLocalSegments(ROUTE_MB2_U, 7), dwells: { 1: 0, 2: 0, 4: 0, 5: 0, 6: 0 }, colorOverride: '#0284c7', lightOverride: '#e0f2fe' }),
        mkTrain({ id: 'F1', type: 'freight', dir: 'down', depA: 14, route: ROUTE_MB2_D, stops: [0, 8], segments: makeLocalSegments(ROUTE_MB2_D, 9), dwells: { 1: 0, 2: 0, 4: 0, 5: 0, 6: 0 } }),
        mkTrain({ id: 'F2', type: 'freight', dir: 'up',   depA: 74, route: ROUTE_MB2_U, stops: [8, 0], segments: makeLocalSegments(ROUTE_MB2_U, 9), dwells: { 1: 0, 2: 0, 4: 0, 5: 0, 6: 0 }, colorOverride: '#92400e', lightOverride: '#fde68a' })
      ],
      hints: [
        { title: 'ヒント 1：複線区間（C〜D〜E・G〜H）ですれ違う', body: '白背景のC〜D〜EとG〜Hは複線のため上下列車が自由にすれ違えます。単線区間（薄ベージュ帯）に入らないよう交換駅や複線端で時間調整しましょう。' },
        { title: 'ヒント 2：貨物は待避6:00以上＆共用中線（C・E・G）で時間分散', body: '長編成の貨物待避は最低6:00（前後3:00マージン）必要です。F1をC中線(10:00)、F2をE中線(10:00)へ振り分けると中線重複せず綺麗に通過できます。' },
        { title: 'ヒント 3：★3の解法例', body: '下り：T1＝00:00、T3＝28:00、L1＝54:00(C4:00 / F2:00)、F1＝16:00(C10:00) ／ 上り(I発)：T2＝22:00、T4＝52:00(E1:00)、L2＝46:00(G4:00 / B4:00)、F2＝05:00(E10:00) で★3達成です！' }
      ]
    }
  };

  global.SujiyaData = {
    APP_VERSION,
    DEFAULT_CYCLE,
    CYCLE,
    CYCLE_SHIFTS,
    MIN_HEADWAY,
    FREIGHT_SIDING_MARGIN,
    FREIGHT_MIN_DWELL,
    MAX_DWELL_EXT,
    CROSS_MARGIN,
    TURNAROUND_MIN,
    SINGLE_EXCHANGE_MARGIN,
    SHARED_SIDING_MARGIN,
    EPS,
    STORAGE_KEY,
    SPEEDS,
    getCycle,
    STATIONS_7,
    STATIONS_11,
    STATIONS_BRANCH,
    STATIONS_ADV_A,
    STATIONS_ADV_B,
    STATIONS_MA2,
    STATIONS_MB1,
    STATIONS_MB2,
    CATEGORIES,
    STAGE_ORDER,
    TYPE_RANK,
    TRAIN_TYPE_META,
    ROUTE_7,
    ROUTE_11,
    ROUTE_F,
    ROUTE_BR,
    ROUTE_ADV_A_MAIN,
    ROUTE_ADV_A_BR,
    ROUTE_ADV_B,
    ROUTE_7_UP,
    ROUTE_MA2_BR_D,
    ROUTE_MA2_BR_U,
    ROUTE_MB1_D,
    ROUTE_MB1_U,
    ROUTE_MB2_D,
    ROUTE_MB2_U,
    makeLocalSegments,
    mkTrain,
    STAGES
  };
})(window);
