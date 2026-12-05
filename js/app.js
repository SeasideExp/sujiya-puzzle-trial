document.addEventListener('DOMContentLoaded', () => {
  'use strict';

  const Data = window.SujiyaData;
  const Sound = window.SujiyaSound;
  const Engine = window.SujiyaEngine;
  const ShareCodec = window.SujiyaShareCodec;
  const Creator = window.SujiyaCreator;
  const Canvas = window.SujiyaCanvas;
  const UI = window.SujiyaUI;

  const {
    APP_VERSION,
    MAX_DWELL_EXT,
    STORAGE_KEY,
    SPEEDS,
    CATEGORIES,
    STAGE_ORDER,
    STAGES
  } = Data;

  const {
    getCycle,
    modCycle,
    canTrainSidingAt,
    evaluateStage
  } = Engine;

  /* =========================================================================
   * 1. 安全な永続化（try/catch＋メモリフォールバック）＆状態管理
   * ========================================================================= */
  const memoryFallbackStorage = {};

  function loadProgress() {
    const base = {};
    for (const id of STAGE_ORDER) base[id] = 0;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          for (const id of STAGE_ORDER) {
            base[id] = Number(parsed[id]) || 0;
          }
          return base;
        }
      }
    } catch (_) {
      // サンドボックス環境ではメモリフォールバックを使用
    }
    for (const id of STAGE_ORDER) {
      if (memoryFallbackStorage[id]) base[id] = memoryFallbackStorage[id];
    }
    return base;
  }

  function saveProgress(prog) {
    for (const id of STAGE_ORDER) {
      memoryFallbackStorage[id] = prog[id] || 0;
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prog));
      }
    } catch (_) {}
  }

  function cloneTrainsList(trains) {
    return trains.map(t => ({
      ...t,
      route: [...t.route],
      stops: [...t.stops],
      segments: t.segments.map(s => ({ ...s })),
      dwells: { ...(t.dwells || {}) }
    }));
  }

  function cloneStageTrains(stageId) {
    return cloneTrainsList(STAGES[stageId].initialTrains);
  }

  const stageTrainsMap = {};
  const selectedMap = {};
  const hintLevelMap = {};
  const notifiedRankMap = {};
  for (const id of STAGE_ORDER) {
    stageTrainsMap[id] = cloneStageTrains(id);
    const firstEditable = STAGES[id].initialTrains.find(t => !t.locked) || STAGES[id].initialTrains[0];
    selectedMap[id] = firstEditable.id;
    hintLevelMap[id] = 1;
    notifiedRankMap[id] = 0;
  }

  const PREFS_STORAGE_KEY = 'sujiya_ui_prefs_v1';

  function loadUiPrefs() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            displayMode: parsed.displayMode === 'pc' ? 'pc' : 'mobile',
            darkMode: !!parsed.darkMode,
            soundOn: parsed.soundOn !== false,
            bgmOn: parsed.bgmOn !== false
          };
        }
      }
    } catch (_) {}
    return { displayMode: 'mobile', darkMode: false, soundOn: true, bgmOn: true };
  }

  function saveUiPrefs() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({
          displayMode: state.displayMode,
          darkMode: state.darkMode,
          soundOn: state.soundOn,
          bgmOn: state.bgmOn
        }));
      }
    } catch (_) {}
  }

  const initialPrefs = loadUiPrefs();

  const state = {
    appMode: 'top', // 'top' | 'play' | 'creator' | 'custom_test' | 'custom_shared'
    displayMode: initialPrefs.displayMode, // 'mobile' | 'pc'
    darkMode: initialPrefs.darkMode,
    collapsed: { tabs: false, routemap: false, bottom: false },
    customStage: null,
    categoryId: 'beginner',     // 初期カテゴリ：入門･初級
    stageId: 'intro',           // 初期ステージ：入門
    stageTrains: stageTrainsMap,
    selectedByStage: selectedMap,
    hintLevelByStage: hintLevelMap,
    sessionNotifiedRank: notifiedRankMap,
    typeFilter: { local: true, semi: true, express: true, rapid: true, freight: true },
    dirFilter: 'both',
    bestStars: loadProgress(),
    soundOn: initialPrefs.soundOn,
    bgmOn: initialPrefs.bgmOn,
    isPlaying: false,
    simTime: 0,
    simSpeed: 1.5,
    overtakeSoundCooldown: 0,
    pulsePhase: 0,
    focusHighlight: null,
    zoomed: false,
    viewOffset: 0
  };

  let evaluation = {
    schedules: {},
    conflicts: [],
    issues: [],
    stationBadgeInfo: {},
    conditionResults: [],
    isClear: false,
    isStar3: false
  };

  const isPlayViewport = () => state.appMode === 'play' || state.appMode === 'custom_test' || state.appMode === 'custom_shared';
  const isCustomMode = () => state.appMode === 'custom_test' || state.appMode === 'custom_shared';
  const activeStageKey = () => (isCustomMode() ? '__custom__' : state.stageId);
  const currentStage = () => (isCustomMode() && state.customStage ? state.customStage : STAGES[state.stageId]);
  const currentTrains = () => state.stageTrains[activeStageKey()];
  const isTypeVisible = (type) => !!state.typeFilter[type];
  const isDirDimmed = (tr) => !!(currentStage().bidirectional && state.dirFilter !== 'both' && Engine.getTrainDir(tr) !== state.dirFilter);
  const isTrainInteractive = (tr) => isTypeVisible(tr.type) && !isDirDimmed(tr);

  function getSelectedTrain() {
    const id = state.selectedByStage[activeStageKey()];
    if (!id) return null;
    return currentTrains().find(t => t.id === id) || null;
  }

  function ensureValidSelection() {
    const key = activeStageKey();
    const sel = getSelectedTrain();
    if (sel && isTrainInteractive(sel)) return;
    const visible = currentTrains().filter(t => isTrainInteractive(t));
    if (visible.length === 0) {
      state.selectedByStage[key] = null;
    } else {
      const editable = visible.find(t => !t.locked) || visible[0];
      state.selectedByStage[key] = editable.id;
    }
  }

  /* =========================================================================
   * 2. DOM初期化 ＆ レンダリング呼び出しヘルパー
   * ========================================================================= */
  const els = UI.init();
  UI.syncVersion(APP_VERSION);
  Sound.setEnabled(state.soundOn);
  Sound.setBgmEnabled(state.bgmOn, { autoStart: false });

  function drawRouteMap() {
    if (!isPlayViewport() || state.collapsed.routemap) return;
    Canvas.renderRouteMap(els.routemapCanvas, {
      stage: currentStage(),
      trains: currentTrains(),
      evaluation,
      state,
      isTypeVisible,
      isDirDimmed,
      onOvertake: (isExpress) => {
        Sound.playOvertakeSE(isExpress);
        state.overtakeSoundCooldown = 1.2;
      }
    });
  }

  function drawDiagram() {
    if (!isPlayViewport()) return;
    Canvas.renderDiagram(els.diagramCanvas, {
      stage: currentStage(),
      trains: currentTrains(),
      selectedTrain: getSelectedTrain(),
      evaluation,
      state,
      isTypeVisible,
      isDirDimmed
    });
  }

  function renderTabs() {
    UI.renderHeaderAndTabs(state, (sid) => {
      if (sid !== state.stageId) {
        Sound.playClick(580);
        switchStage(sid);
      }
    });
  }

  function renderFilters() {
    UI.renderFilterBar(currentStage(), state, {
      onChangeDir: (dir) => {
        if (state.dirFilter === dir) return;
        state.dirFilter = dir;
        ensureValidSelection();
        Sound.playClick(600);
        renderFilters();
        renderControls();
        drawDiagram();
        drawRouteMap();
      },
      onToggleType: (t) => {
        state.typeFilter[t] = !state.typeFilter[t];
        ensureValidSelection();
        Sound.playClick(580);
        renderFilters();
        renderControls();
        drawDiagram();
        drawRouteMap();
      },
      onShowAll: () => {
        for (const t of currentStage().types) state.typeFilter[t] = true;
        state.dirFilter = 'both';
        ensureValidSelection();
        Sound.playClick(640);
        renderFilters();
        renderControls();
        drawDiagram();
        drawRouteMap();
      }
    });
  }

  function renderControls() {
    UI.renderControlPanel(
      currentStage(),
      currentTrains(),
      getSelectedTrain(),
      isTrainInteractive,
      {
        onSelectTrain: (tr) => {
          state.selectedByStage[activeStageKey()] = tr.id;
          if (tr.locked) Sound.playLockedBeep();
          else Sound.playClick(540);
          renderControls();
          drawDiagram();
        },
        onAdjustDwell: (sIdx, delta) => {
          adjustDwell(sIdx, delta);
        }
      }
    );
  }

  function handleSelectDiagIssue(item) {
    if (item.targetTrainId) {
      const tr = currentTrains().find(t => t.id === item.targetTrainId);
      if (tr) {
        let needFilterRender = false;
        if (!state.typeFilter[tr.type]) {
          state.typeFilter[tr.type] = true;
          needFilterRender = true;
        }
        if (isDirDimmed(tr)) {
          state.dirFilter = 'both';
          needFilterRender = true;
        }
        if (needFilterRender) renderFilters();
        state.selectedByStage[activeStageKey()] = tr.id;
      }
    }
    if (state.zoomed) {
      const cyc = getCycle(currentStage());
      state.viewOffset = item.focusTime - (cyc >= 120 ? 30 : 17);
      Canvas.getViewTimeBounds(state, currentStage());
    }
    UI.closeDiagWindow();

    state.focusHighlight = {
      u: item.focusU,
      v: item.focusV,
      frac: item.focusFrac || 0,
      isBranchRow: !!item.isBranchRow,
      time: item.focusTime,
      startTime: performance.now(),
      duration: 2000,
      color: '#dc2626'
    };

    Sound.playFocusPing();
    renderControls();
    drawDiagram();
    drawRouteMap();
  }

  /* =========================================================================
   * 3. 操作ハンドラ・ステージ切替
   * ========================================================================= */
  function onTimetableChanged(playFeedbackSound = true) {
    evaluation = evaluateStage(currentStage(), currentTrains());
    UI.renderConditionChips(evaluation);
    renderControls();
    drawDiagram();
    drawRouteMap();
    if (UI.isDiagWindowOpen()) {
      UI.renderDiagWindow(evaluation, handleSelectDiagIssue);
    }
    if (playFeedbackSound) {
      Sound.playClick(620);
    }

    const key = activeStageKey();
    const newRank = evaluation.isStar3 ? 3 : (evaluation.isClear ? 2 : 0);

    if (state.appMode === 'custom_test') {
      Creator.syncFromLiveTrains(currentTrains());
      Creator.setVerifiedResult(evaluation.isClear, newRank);
      updateCustomHeaderUI();
    }

    if (newRank > 0) {
      if (!isCustomMode()) {
        const prevBest = state.bestStars[state.stageId] || 0;
        if (newRank > prevBest) {
          state.bestStars[state.stageId] = newRank;
          saveProgress(state.bestStars);
          renderTabs();
        }
      }
      if (newRank > (state.sessionNotifiedRank[key] || 0)) {
        state.sessionNotifiedRank[key] = newRank;
        if (dragState) {
          try { els.diagramCanvas.releasePointerCapture(dragState.pointerId); } catch (_) {}
          dragState = null;
        }
        Sound.playClearFanfare(newRank === 3);
        UI.showClearModal(currentStage(), evaluation, newRank);
      }
    }
  }

  function adjustDepA(delta) {
    const sel = getSelectedTrain();
    if (!sel || sel.locked) {
      Sound.playLockedBeep();
      return;
    }
    sel.depA = modCycle(sel.depA + delta, getCycle(currentStage()));
    onTimetableChanged(true);
  }

  function adjustDwell(stationIdx, delta) {
    const sel = getSelectedTrain();
    const stage = currentStage();
    if (!sel || !canTrainSidingAt(sel, stage, stationIdx)) return;
    const cur = (sel.dwells && sel.dwells[stationIdx]) || 0;
    const next = Math.max(0, Math.min(MAX_DWELL_EXT, cur + delta));
    if (next !== cur) {
      if (!sel.dwells) sel.dwells = {};
      sel.dwells[stationIdx] = next;
      onTimetableChanged(true);
    }
  }

  function setPlaying(flag) {
    state.isPlaying = flag;
    UI.setPlayingUI(flag, state.simTime);
    drawDiagram();
    drawRouteMap();
  }

  function switchStage(stageId) {
    if (!STAGES[stageId]) return;
    state.stageId = stageId;
    state.categoryId = STAGES[stageId].category;
    state.customStage = null;
    applyAppLayoutMode('play');
    state.typeFilter = { local: true, semi: true, express: true, rapid: true, freight: true };
    state.dirFilter = 'both';
    state.focusHighlight = null;
    state.zoomed = false;
    state.viewOffset = 0;
    setPlaying(false);
    state.simTime = 0;
    UI.updateClockBadge(false, 0);
    UI.closeDiagWindow();

    ensureValidSelection();
    evaluation = evaluateStage(currentStage(), currentTrains());
    UI.setRouteCaption(currentStage().caption);
    renderTabs();
    UI.renderConditionChips(evaluation);
    renderFilters();
    renderControls();
    drawRouteMap();
    drawDiagram();
  }

  /* ==================== モード切替 / 作問・あいことば・CSV制御 ==================== */
  const appShell = document.getElementById('app-shell');
  const topScreenEl = document.getElementById('top-screen');
  const playWorkspaceEl = document.getElementById('play-workspace');
  const modeBarEl = document.getElementById('mode-bar');
  const stageNavWrap = document.getElementById('stage-nav-wrap');
  const stageNavBody = document.getElementById('stage-nav-body');
  const btnToggleTabs = document.getElementById('btn-toggle-tabs');
  const routemapBox = document.getElementById('routemap-box');
  const btnToggleRoutemap = document.getElementById('btn-toggle-routemap');
  const bottomPanelBody = document.getElementById('bottom-panel-body');
  const btnToggleBottom = document.getElementById('btn-toggle-bottom');
  const customPlayBar = document.getElementById('custom-play-bar');
  const creatorShell = document.getElementById('creator-shell');
  const topPanelEl = document.querySelector('.top-panel');
  const mainAreaEl = document.querySelector('.main-area');
  const bottomPanelEl = document.getElementById('bottom-panel');
  const btnTopHome = document.getElementById('btn-top-home');
  const btnModeTop = document.getElementById('btn-mode-top');
  const btnModePlay = document.getElementById('btn-mode-play');
  const btnModeCreate = document.getElementById('btn-mode-create');
  const btnDispMobile = document.getElementById('btn-disp-mobile');
  const btnDispPc = document.getElementById('btn-disp-pc');
  const btnThemeLight = document.getElementById('btn-theme-light');
  const btnThemeDark = document.getElementById('btn-theme-dark');
  const btnSettingMobile = document.getElementById('btn-setting-mobile');
  const btnSettingPc = document.getElementById('btn-setting-pc');
  const btnSettingBgm = document.getElementById('btn-setting-bgm');
  const btnSettingSe = document.getElementById('btn-setting-se');
  const customPlayTitle = document.getElementById('custom-play-title');
  const customAuthorPill = document.getElementById('custom-author-pill');
  const btnCustomBack = document.getElementById('btn-custom-back');
  const btnCustomCsv = document.getElementById('btn-custom-csv');
  const btnCustomIssue = document.getElementById('btn-custom-issue');
  const btnCustomPassphrase = document.getElementById('btn-custom-passphrase');
  const csvFileInput = document.getElementById('csv-file-input');

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast-banner');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function showAlert(title, msg) {
    document.getElementById('alert-title').textContent = title;
    document.getElementById('alert-body').textContent = msg;
    document.getElementById('alert-modal').classList.remove('hidden');
  }

  function updateCustomHeaderUI() {
    if (!isCustomMode() || !state.customStage) return;
    customPlayTitle.textContent = state.customStage.title;
    if (state.appMode === 'custom_test') {
      const dr = Creator.getDraft();
      btnCustomBack.textContent = '← エディタに戻る';
      btnCustomCsv.classList.remove('hidden');
      btnCustomIssue.classList.remove('hidden');
      btnCustomPassphrase.classList.add('hidden');
      if (dr.isVerified && dr.authorStar >= 2) {
        customAuthorPill.textContent = `認証済：★${dr.authorStar}`;
        customAuthorPill.classList.add('verified');
        btnCustomIssue.textContent = '🔓 あいことば発行';
        btnCustomIssue.classList.remove('locked');
      } else {
        customAuthorPill.textContent = 'テストプレイ中';
        customAuthorPill.classList.remove('verified');
        btnCustomIssue.textContent = '🔒 あいことば発行';
        btnCustomIssue.classList.add('locked');
      }
    } else {
      customAuthorPill.textContent = `作者記録：★${state.customStage.authorStar || 2}`;
      customAuthorPill.classList.add('verified');
      btnCustomBack.textContent = '← 公式ステージへ';
      btnCustomCsv.classList.add('hidden');
      btnCustomIssue.classList.add('hidden');
      btnCustomPassphrase.classList.remove('hidden');
    }
  }

  function syncAudioUI({ autoStartBgm = true } = {}) {
    Sound.setEnabled(state.soundOn);
    Sound.setBgmEnabled(state.bgmOn, { autoStart: autoStartBgm });
    UI.setSoundButtonUI(state.soundOn || state.bgmOn);
    if (btnSettingBgm) {
      btnSettingBgm.textContent = state.bgmOn ? 'ON' : 'OFF';
      btnSettingBgm.classList.toggle('on', state.bgmOn);
    }
    if (btnSettingSe) {
      btnSettingSe.textContent = state.soundOn ? 'ON' : 'OFF';
      btnSettingSe.classList.toggle('on', state.soundOn);
    }
  }

  function applyDarkMode(flag) {
    state.darkMode = !!flag;
    appShell.classList.toggle('dark-mode', state.darkMode);
    if (document.body) document.body.classList.toggle('dark-mode', state.darkMode);
    if (btnThemeLight) btnThemeLight.classList.toggle('active', !state.darkMode);
    if (btnThemeDark) btnThemeDark.classList.toggle('active', state.darkMode);
    saveUiPrefs();
    if (isPlayViewport()) {
      drawRouteMap();
      drawDiagram();
    }
  }

  function applyDisplayMode(mode) {
    state.displayMode = mode === 'pc' ? 'pc' : 'mobile';
    appShell.classList.toggle('pc-mode', state.displayMode === 'pc');
    if (btnDispMobile) btnDispMobile.classList.toggle('active', state.displayMode === 'mobile');
    if (btnDispPc) btnDispPc.classList.toggle('active', state.displayMode === 'pc');
    if (btnSettingMobile) btnSettingMobile.classList.toggle('active', state.displayMode === 'mobile');
    if (btnSettingPc) btnSettingPc.classList.toggle('active', state.displayMode === 'pc');
    saveUiPrefs();
    if (isPlayViewport()) {
      requestAnimationFrame(() => handleResize());
    }
  }

  function applyCollapsedStates() {
    const c = state.collapsed;
    if (stageNavBody && btnToggleTabs) {
      stageNavBody.classList.toggle('hidden', c.tabs);
      btnToggleTabs.textContent = c.tabs ? '▼ タブを開く' : '▲ タブを畳む';
      btnToggleTabs.setAttribute('aria-expanded', String(!c.tabs));
    }
    if (routemapBox && els.routemapCanvas && btnToggleRoutemap) {
      els.routemapCanvas.classList.toggle('hidden', c.routemap);
      routemapBox.classList.toggle('is-collapsed', c.routemap);
      btnToggleRoutemap.textContent = c.routemap ? '▼ 路線図を開く' : '▲ 畳む';
      btnToggleRoutemap.setAttribute('aria-expanded', String(!c.routemap));
    }
    if (bottomPanelEl && bottomPanelBody && btnToggleBottom) {
      bottomPanelBody.classList.toggle('hidden', c.bottom);
      bottomPanelEl.classList.toggle('is-collapsed', c.bottom);
      btnToggleBottom.textContent = c.bottom ? '▼ 列車パネルを開く' : '▲ 畳む';
      btnToggleBottom.setAttribute('aria-expanded', String(!c.bottom));
    }
    if (isPlayViewport()) {
      requestAnimationFrame(() => handleResize());
    }
  }

  function applyAppLayoutMode(mode) {
    state.appMode = mode;
    const isTop = mode === 'top';
    const isCreator = mode === 'creator';
    const isCustom = mode === 'custom_test' || mode === 'custom_shared';

    if (btnModeTop) btnModeTop.classList.toggle('active', isTop);
    btnModePlay.classList.toggle('active', mode === 'play' || mode === 'custom_shared');
    btnModeCreate.classList.toggle('active', mode === 'creator' || mode === 'custom_test');

    if (modeBarEl) modeBarEl.classList.toggle('hidden', isTop);
    if (topScreenEl) topScreenEl.classList.toggle('hidden', !isTop);
    stageNavWrap.classList.toggle('hidden', isTop || isCreator || isCustom);
    customPlayBar.classList.toggle('hidden', !isCustom);
    creatorShell.classList.toggle('hidden', !isCreator);
    if (playWorkspaceEl) playWorkspaceEl.classList.toggle('hidden', isTop || isCreator);
    topPanelEl.classList.toggle('hidden', isTop || isCreator);
    mainAreaEl.classList.toggle('hidden', isTop || isCreator);
    bottomPanelEl.classList.toggle('hidden', isTop || isCreator);
    if (btnTopHome) btnTopHome.disabled = isTop;
    document.getElementById('btn-reset').disabled = isTop || isCreator;
    Sound.setBgmScene(isTop ? 'top' : 'puzzle');
    if (isCustom) updateCustomHeaderUI();
  }

  function openTopScreen() {
    setPlaying(false);
    UI.closeDiagWindow();
    applyAppLayoutMode('top');
    UI.renderTopScreen(state, (sid) => {
      Sound.playClick(600);
      switchStage(sid);
    });
  }

  function startCustomStagePlay(stageObj, mode) {
    state.customStage = stageObj;
    state.stageTrains.__custom__ = cloneTrainsList(stageObj.initialTrains);
    const firstEditable = state.stageTrains.__custom__.find(t => !t.locked) || state.stageTrains.__custom__[0];
    state.selectedByStage.__custom__ = firstEditable ? firstEditable.id : null;
    state.hintLevelByStage.__custom__ = 1;
    state.sessionNotifiedRank.__custom__ = 0;

    state.typeFilter = { local: true, semi: true, express: true, rapid: true, freight: true };
    state.dirFilter = 'both';
    state.focusHighlight = null;
    state.zoomed = false;
    state.viewOffset = 0;
    state.isPlaying = false;
    state.simTime = 0;
    UI.setPlayingUI(false, 0);
    UI.updateClockBadge(false, 0);
    UI.closeDiagWindow();

    applyAppLayoutMode(mode);
    ensureValidSelection();
    evaluation = evaluateStage(currentStage(), currentTrains());
    if (mode === 'custom_test') {
      const rank = evaluation.isStar3 ? 3 : (evaluation.isClear ? 2 : 0);
      Creator.setVerifiedResult(evaluation.isClear, rank);
      updateCustomHeaderUI();
    }
    UI.setRouteCaption(currentStage().caption);
    UI.renderConditionChips(evaluation);
    renderFilters();
    renderControls();
    drawRouteMap();
    drawDiagram();
  }

  function triggerCSVExport(draftObj) {
    try {
      const { blob, filename } = ShareCodec.exportDraftCSV(draftObj);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`CSVを保存しました (${filename})`);
    } catch (err) {
      showAlert('⚠️ CSV保存エラー', String(err && err.message ? err.message : err));
    }
  }

  function openDraftsModal() {
    const listEl = document.getElementById('drafts-list');
    const slots = ShareCodec.loadDraftSlots();
    if (slots.length === 0) {
      listEl.innerHTML = '<div class="empty-filter-msg">保存された下書きはありません（「💾 下書き保存」で最大5件保存できます）</div>';
    } else {
      listEl.innerHTML = '';
      for (const s of slots) {
        const dt = new Date(s.updatedAt || Date.now());
        const ts = `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        const row = document.createElement('div');
        row.className = 'draft-slot-row';
        const infoDiv = document.createElement('div');
        infoDiv.className = 'draft-slot-info';
        const titleDiv = document.createElement('div');
        titleDiv.className = 'draft-slot-title';
        titleDiv.textContent = `${ShareCodec.getDraftTitle(s)} (${s.stations.length}駅・${s.trains.length}本)`;
        const subDiv = document.createElement('div');
        subDiv.className = 'draft-slot-sub';
        subDiv.textContent = s.memo ? `${ts} / ${s.memo}` : ts;
        infoDiv.append(titleDiv, subDiv);

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'cr-mini-btn primary';
        openBtn.textContent = '開く';

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'cr-del-btn';
        delBtn.textContent = '✕';

        row.append(infoDiv, openBtn, delBtn);
        openBtn.addEventListener('click', () => {
          Sound.playClick(600);
          document.getElementById('drafts-modal').classList.add('hidden');
          Creator.setDraft(s, 1);
          applyAppLayoutMode('creator');
          showToast('下書きを読み込みました');
        });
        delBtn.addEventListener('click', () => {
          Sound.playClick(480);
          ShareCodec.deleteDraftSlot(s.draftId);
          openDraftsModal();
          if (state.appMode === 'creator') Creator.render();
        });
        listEl.appendChild(row);
      }
    }
    document.getElementById('drafts-modal').classList.remove('hidden');
  }

  /* =========================================================================
   * 4. ダイヤグラムCanvas ポインタ操作（全サイクルシフト実線ヒットテスト対応）
   * ========================================================================= */
  let dragState = null;

  els.diagramCanvas.addEventListener('pointerdown', (e) => {
    const rect = els.diagramCanvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const hit = Canvas.hitTestTrain(px, py, {
      stage: currentStage(),
      trains: currentTrains(),
      selectedTrain: getSelectedTrain(),
      state,
      isTypeVisible,
      isDirDimmed
    });

    if (hit) {
      e.preventDefault();
      const key = activeStageKey();
      if (state.selectedByStage[key] !== hit.id) {
        state.selectedByStage[key] = hit.id;
        if (hit.locked) Sound.playLockedBeep();
        else Sound.playClick(540);
        renderControls();
        drawDiagram();
      } else if (hit.locked) {
        Sound.playLockedBeep();
      }
      if (hit.locked) return;

      try { els.diagramCanvas.setPointerCapture(e.pointerId); } catch (_) {}
      dragState = {
        mode: 'train',
        pointerId: e.pointerId,
        trainId: hit.id,
        startX: e.clientX,
        initialDepA: hit.depA,
        lastDepA: hit.depA
      };
    } else if (state.zoomed) {
      e.preventDefault();
      try { els.diagramCanvas.setPointerCapture(e.pointerId); } catch (_) {}
      dragState = {
        mode: 'pan',
        pointerId: e.pointerId,
        startX: e.clientX,
        initialOffset: state.viewOffset
      };
    }
  });

  els.diagramCanvas.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - dragState.startX;

    if (dragState.mode === 'train') {
      const st = currentStage();
      const delta = Math.round(Canvas.xToTimeDelta(dx, state, st));
      const nextDep = modCycle(dragState.initialDepA + delta, getCycle(st));
      if (nextDep !== dragState.lastDepA) {
        dragState.lastDepA = nextDep;
        const tr = currentTrains().find(t => t.id === dragState.trainId);
        if (tr) {
          tr.depA = nextDep;
          onTimetableChanged(true);
        }
      }
    } else if (dragState.mode === 'pan') {
      const st = currentStage();
      state.viewOffset = dragState.initialOffset - Canvas.xToTimeDelta(dx, state, st);
      Canvas.getViewTimeBounds(state, st);
      drawDiagram();
    }
  });

  const endDrag = (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    try { els.diagramCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
    dragState = null;
  };

  els.diagramCanvas.addEventListener('pointerup', endDrag);
  els.diagramCanvas.addEventListener('pointercancel', endDrag);

  /* =========================================================================
   * 5. イベントリスナー登録
   * ========================================================================= */
  // カテゴリタブ切替
  document.querySelectorAll('.cat-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const catId = btn.dataset.cat;
      if (catId === state.categoryId) return;
      Sound.playClick(580);
      const cat = CATEGORIES.find(c => c.id === catId);
      if (cat && cat.stageIds.length > 0) {
        switchStage(cat.stageIds[0]);
      }
    });
  });

  // サウンド切替（ヘッダ右上ボタン：SE＋BGM一括ON/OFF）
  els.btnSound.addEventListener('click', () => {
    const nextAudio = !(state.soundOn || state.bgmOn);
    state.soundOn = nextAudio;
    state.bgmOn = nextAudio;
    syncAudioUI();
    saveUiPrefs();
    if (nextAudio) {
      Sound.startBgmIfNeeded();
      Sound.playClick(660);
    }
  });

  // UI設定モーダル（右上歯車ボタン）
  const openSettingsModal = () => {
    Sound.playClick(560);
    if (els.settingsModal) els.settingsModal.classList.remove('hidden');
  };
  const closeSettingsModal = () => {
    if (els.settingsModal) els.settingsModal.classList.add('hidden');
  };
  const btnSettings = document.getElementById('btn-settings');
  if (btnSettings) btnSettings.addEventListener('click', openSettingsModal);
  const btnCloseSettings = document.getElementById('btn-close-settings');
  if (btnCloseSettings) btnCloseSettings.addEventListener('click', closeSettingsModal);
  const btnOkSettings = document.getElementById('btn-ok-settings');
  if (btnOkSettings) btnOkSettings.addEventListener('click', closeSettingsModal);
  if (els.settingsModal) {
    els.settingsModal.addEventListener('click', (e) => {
      if (e.target === els.settingsModal) closeSettingsModal();
    });
  }
  if (btnThemeLight) {
    btnThemeLight.addEventListener('click', () => {
      Sound.playClick(620);
      applyDarkMode(false);
    });
  }
  if (btnThemeDark) {
    btnThemeDark.addEventListener('click', () => {
      Sound.playClick(520);
      applyDarkMode(true);
    });
  }
  if (btnSettingMobile) {
    btnSettingMobile.addEventListener('click', () => {
      Sound.playClick(600);
      applyDisplayMode('mobile');
    });
  }
  if (btnSettingPc) {
    btnSettingPc.addEventListener('click', () => {
      Sound.playClick(640);
      applyDisplayMode('pc');
    });
  }
  if (btnSettingBgm) {
    btnSettingBgm.addEventListener('click', () => {
      state.bgmOn = !state.bgmOn;
      syncAudioUI();
      saveUiPrefs();
      if (state.bgmOn) Sound.startBgmIfNeeded();
      Sound.playClick(600);
    });
  }
  if (btnSettingSe) {
    btnSettingSe.addEventListener('click', () => {
      state.soundOn = !state.soundOn;
      syncAudioUI();
      saveUiPrefs();
      if (state.soundOn) Sound.playClick(660);
    });
  }

  // 初回ユーザー操作でBGM再生をアンロック（初回クリックが音声ボタン自体ならミュート操作を邪魔しない）
  const unlockBgmOnFirstGesture = (e) => {
    if (e && e.target && e.target.closest && e.target.closest('#btn-sound')) return;
    document.removeEventListener('pointerdown', unlockBgmOnFirstGesture);
    if (state.bgmOn) Sound.startBgmIfNeeded();
  };
  document.addEventListener('pointerdown', unlockBgmOnFirstGesture, { passive: true });

  // ルール説明モーダル
  document.getElementById('btn-rules').addEventListener('click', () => {
    Sound.playClick(560);
    els.rulesModal.classList.remove('hidden');
  });
  document.getElementById('btn-close-rules').addEventListener('click', () => els.rulesModal.classList.add('hidden'));
  document.getElementById('btn-ok-rules').addEventListener('click', () => els.rulesModal.classList.add('hidden'));
  els.rulesModal.addEventListener('click', (e) => { if (e.target === els.rulesModal) els.rulesModal.classList.add('hidden'); });

  // リセット確認モーダル（左上リセットボタン）
  const openResetModal = () => {
    Sound.playClick(460);
    const st = currentStage();
    els.resetModalDesc.textContent = `「${st.title}」で調整したダイヤが初期状態に戻ります。よろしいですか？`;
    els.resetModal.classList.remove('hidden');
  };
  const closeResetModal = () => els.resetModal.classList.add('hidden');

  document.getElementById('btn-reset').addEventListener('click', openResetModal);
  document.getElementById('btn-close-reset').addEventListener('click', closeResetModal);
  document.getElementById('btn-cancel-reset').addEventListener('click', closeResetModal);
  els.resetModal.addEventListener('click', (e) => { if (e.target === els.resetModal) closeResetModal(); });
  document.getElementById('btn-confirm-reset').addEventListener('click', () => {
    closeResetModal();
    const sid = activeStageKey();
    state.stageTrains[sid] = isCustomMode()
      ? cloneTrainsList(currentStage().initialTrains)
      : cloneStageTrains(sid);
    state.sessionNotifiedRank[sid] = 0;
    const firstEditable = state.stageTrains[sid].find(t => !t.locked) || state.stageTrains[sid][0];
    state.selectedByStage[sid] = firstEditable ? firstEditable.id : null;
    state.focusHighlight = null;
    setPlaying(false);
    state.simTime = 0;
    UI.updateClockBadge(false, 0);
    onTimetableChanged(true);
  });

  // 「🔍 何がダメ？」診断別窓
  document.getElementById('btn-diag').addEventListener('click', () => {
    Sound.playClick(600);
    if (UI.isDiagWindowOpen()) UI.closeDiagWindow();
    else UI.openDiagWindow(evaluation, handleSelectDiagIssue);
  });
  document.getElementById('btn-close-diag').addEventListener('click', () => UI.closeDiagWindow());
  els.diagBackdrop.addEventListener('click', (e) => { if (e.target === els.diagBackdrop) UI.closeDiagWindow(); });

  // 拡大／全体切替
  els.btnZoom.addEventListener('click', () => {
    state.zoomed = !state.zoomed;
    if (state.zoomed) {
      const st = currentStage();
      const sel = getSelectedTrain();
      state.viewOffset = sel ? sel.depA - (getCycle(st) >= 120 ? 24 : 12) : 0;
      Canvas.getViewTimeBounds(state, st);
    }
    Sound.playClick(620);
    renderFilters();
    drawDiagram();
  });

  // 発車時刻微調整ボタン
  document.getElementById('btn-dep-m5').addEventListener('click', () => adjustDepA(-10));
  document.getElementById('btn-dep-m30').addEventListener('click', () => adjustDepA(-1));
  document.getElementById('btn-dep-p30').addEventListener('click', () => adjustDepA(1));
  document.getElementById('btn-dep-p5').addEventListener('click', () => adjustDepA(10));

  // 運行テスト再生／停止・速度切替
  els.btnPlay.addEventListener('click', () => {
    Sound.playClick(580);
    setPlaying(!state.isPlaying);
  });

  els.btnSpeed.addEventListener('click', () => {
    const idx = SPEEDS.indexOf(state.simSpeed);
    state.simSpeed = SPEEDS[(idx + 1) % SPEEDS.length];
    UI.setSpeedButtonUI(state.simSpeed);
    Sound.playClick(660);
  });

  // ヒントモーダル
  const closeHintConfirmModal = () => {
    if (els.hintConfirmModal) els.hintConfirmModal.classList.add('hidden');
  };
  const closeHintModal = () => {
    closeHintConfirmModal();
    els.hintModal.classList.add('hidden');
  };
  const advanceHintLevel = () => {
    const st = currentStage();
    const key = activeStageKey();
    state.hintLevelByStage[key] = Math.min(st.hints.length, (state.hintLevelByStage[key] || 1) + 1);
    Sound.playClick(640);
    UI.renderHintModal(st, state.hintLevelByStage[key]);
  };

  document.getElementById('btn-hint').addEventListener('click', () => {
    Sound.playClick(560);
    const st = currentStage();
    const key = activeStageKey();
    UI.renderHintModal(st, state.hintLevelByStage[key] || 1);
    els.hintModal.classList.remove('hidden');
  });
  els.btnNextHint.addEventListener('click', () => {
    const st = currentStage();
    const key = activeStageKey();
    const curLevel = state.hintLevelByStage[key] || 1;
    const nextLevel = Math.min(st.hints.length, curLevel + 1);
    if (st.hints.length > 1 && nextLevel === st.hints.length && curLevel < st.hints.length && els.hintConfirmModal) {
      Sound.playClick(460);
      els.hintConfirmModal.classList.remove('hidden');
      return;
    }
    advanceHintLevel();
  });
  document.getElementById('btn-close-hint').addEventListener('click', closeHintModal);
  document.getElementById('btn-ok-hint').addEventListener('click', closeHintModal);
  els.hintModal.addEventListener('click', (e) => { if (e.target === els.hintModal) closeHintModal(); });

  const btnCloseHintConfirm = document.getElementById('btn-close-hint-confirm');
  const btnCancelHintConfirm = document.getElementById('btn-cancel-hint-confirm');
  const btnOkHintConfirm = document.getElementById('btn-ok-hint-confirm');
  if (btnCloseHintConfirm) btnCloseHintConfirm.addEventListener('click', closeHintConfirmModal);
  if (btnCancelHintConfirm) btnCancelHintConfirm.addEventListener('click', closeHintConfirmModal);
  if (els.hintConfirmModal) {
    els.hintConfirmModal.addEventListener('click', (e) => {
      if (e.target === els.hintConfirmModal) closeHintConfirmModal();
    });
  }
  if (btnOkHintConfirm) {
    btnOkHintConfirm.addEventListener('click', () => {
      closeHintConfirmModal();
      advanceHintLevel();
    });
  }

  // 作問・あいことば・CSVイベントバインド
  Creator.init(creatorShell, {
    onStartTestPlay: (draftObj) => {
      const stageObj = ShareCodec.buildStageFromCustomConfig(draftObj, { resetPositions: false, isPassphrasePlay: false });
      startCustomStagePlay(stageObj, 'custom_test');
    },
    onExportCSV: (draftObj) => {
      triggerCSVExport(draftObj);
    },
    onTriggerCSVImport: () => {
      csvFileInput.value = '';
      csvFileInput.click();
    },
    onOpenDraftsModal: () => {
      openDraftsModal();
    },
    onToast: (msg) => {
      showToast(msg);
    }
  });

  const enterCreatorMode = () => {
    if (state.appMode === 'creator') return;
    Sound.playClick(600);
    if (state.appMode === 'custom_test') {
      Creator.syncFromLiveTrains(currentTrains());
    }
    setPlaying(false);
    UI.closeDiagWindow();
    applyAppLayoutMode('creator');
    Creator.render();
  };

  if (btnTopHome) {
    btnTopHome.addEventListener('click', () => {
      if (state.appMode === 'top') return;
      Sound.playClick(560);
      if (state.appMode === 'custom_test') {
        Creator.syncFromLiveTrains(currentTrains());
      }
      openTopScreen();
    });
  }

  if (btnModeTop) {
    btnModeTop.addEventListener('click', () => {
      if (state.appMode === 'top') return;
      Sound.playClick(560);
      if (state.appMode === 'custom_test') {
        Creator.syncFromLiveTrains(currentTrains());
      }
      openTopScreen();
    });
  }

  btnModePlay.addEventListener('click', () => {
    if (state.appMode === 'play') return;
    Sound.playClick(580);
    if (state.appMode === 'custom_test') {
      Creator.syncFromLiveTrains(currentTrains());
    }
    switchStage(state.stageId);
  });

  btnModeCreate.addEventListener('click', enterCreatorMode);
  const btnTopCreate = document.getElementById('btn-top-create');
  if (btnTopCreate) btnTopCreate.addEventListener('click', enterCreatorMode);

  if (btnDispMobile) {
    btnDispMobile.addEventListener('click', () => {
      Sound.playClick(600);
      applyDisplayMode('mobile');
    });
  }
  if (btnDispPc) {
    btnDispPc.addEventListener('click', () => {
      Sound.playClick(640);
      applyDisplayMode('pc');
    });
  }

  if (btnToggleTabs) {
    btnToggleTabs.addEventListener('click', () => {
      Sound.playClick(560);
      state.collapsed.tabs = !state.collapsed.tabs;
      applyCollapsedStates();
    });
  }
  if (btnToggleRoutemap) {
    btnToggleRoutemap.addEventListener('click', () => {
      Sound.playClick(560);
      state.collapsed.routemap = !state.collapsed.routemap;
      applyCollapsedStates();
    });
  }
  if (btnToggleBottom) {
    btnToggleBottom.addEventListener('click', () => {
      Sound.playClick(560);
      state.collapsed.bottom = !state.collapsed.bottom;
      applyCollapsedStates();
    });
  }

  const openAboutModal = () => {
    Sound.playClick(560);
    if (els.aboutModal) els.aboutModal.classList.remove('hidden');
  };
  const closeAboutModal = () => {
    if (els.aboutModal) els.aboutModal.classList.add('hidden');
  };
  const btnOpenAbout = document.getElementById('btn-open-about');
  if (btnOpenAbout) btnOpenAbout.addEventListener('click', openAboutModal);
  const btnCloseAbout = document.getElementById('btn-close-about');
  if (btnCloseAbout) btnCloseAbout.addEventListener('click', closeAboutModal);
  const btnOkAbout = document.getElementById('btn-ok-about');
  if (btnOkAbout) btnOkAbout.addEventListener('click', closeAboutModal);
  if (els.aboutModal) {
    els.aboutModal.addEventListener('click', (e) => {
      if (e.target === els.aboutModal) closeAboutModal();
    });
  }

  btnCustomBack.addEventListener('click', () => {
    Sound.playClick(560);
    if (state.appMode === 'custom_test') {
      Creator.syncFromLiveTrains(currentTrains());
      setPlaying(false);
      UI.closeDiagWindow();
      applyAppLayoutMode('creator');
      Creator.render();
    } else {
      switchStage(state.stageId);
    }
  });

  btnCustomCsv.addEventListener('click', () => {
    if (state.appMode !== 'custom_test') return;
    Sound.playClick(620);
    Creator.syncFromLiveTrains(currentTrains());
    triggerCSVExport(ShareCodec.cloneDraft(Creator.getDraft()));
  });

  btnCustomIssue.addEventListener('click', () => {
    if (state.appMode !== 'custom_test') return;
    const dr = Creator.getDraft();
    if (!dr.isVerified || (dr.authorStar || 0) < 2) {
      Sound.playLockedBeep();
      showToast('先にテストプレイで★2以上クリアしてください');
      return;
    }
    try {
      const encoded = ShareCodec.encodePassphrase(dr);
      Sound.playClick(680);
      document.getElementById('passphrase-out-meta').textContent =
        `${ShareCodec.getDraftTitle(dr)}（${encoded.length}文字 / 作者記録：★${dr.authorStar}）`;
      document.getElementById('passphrase-out-text').value = encoded.formatted;
      document.getElementById('passphrase-copy-msg').classList.add('hidden');
      document.getElementById('passphrase-out-modal').classList.remove('hidden');
    } catch (err) {
      Sound.playLockedBeep();
      showAlert('⚠️ 発行エラー', String(err && err.message ? err.message : err));
    }
  });

  const openPassphraseInModal = () => {
    Sound.playClick(580);
    document.getElementById('passphrase-in-text').value = '';
    document.getElementById('passphrase-in-error').classList.add('hidden');
    document.getElementById('passphrase-in-modal').classList.remove('hidden');
  };
  document.getElementById('btn-open-passphrase-in').addEventListener('click', openPassphraseInModal);
  const btnTopPassphrase = document.getElementById('btn-top-passphrase');
  if (btnTopPassphrase) btnTopPassphrase.addEventListener('click', openPassphraseInModal);
  btnCustomPassphrase.addEventListener('click', openPassphraseInModal);

  const closePassphraseInModal = () => document.getElementById('passphrase-in-modal').classList.add('hidden');
  document.getElementById('btn-close-passphrase-in').addEventListener('click', closePassphraseInModal);
  document.getElementById('btn-cancel-passphrase-in').addEventListener('click', closePassphraseInModal);
  document.getElementById('passphrase-in-modal').addEventListener('click', (e) => {
    if (e.target.id === 'passphrase-in-modal') closePassphraseInModal();
  });

  document.getElementById('btn-load-passphrase').addEventListener('click', () => {
    const raw = document.getElementById('passphrase-in-text').value;
    const res = ShareCodec.decodePassphrase(raw);
    const errEl = document.getElementById('passphrase-in-error');
    if (!res.ok) {
      Sound.playLockedBeep();
      errEl.textContent = res.error;
      errEl.classList.remove('hidden');
      return;
    }
    errEl.classList.add('hidden');
    closePassphraseInModal();
    if (state.appMode === 'custom_test') {
      Creator.syncFromLiveTrains(currentTrains());
    }
    Sound.playClick(680);
    startCustomStagePlay(res.stage, 'custom_shared');
    showToast(`「${res.stage.title}」を読み込みました`);
  });

  const closePassphraseOutModal = () => document.getElementById('passphrase-out-modal').classList.add('hidden');
  document.getElementById('btn-close-passphrase-out').addEventListener('click', closePassphraseOutModal);
  document.getElementById('btn-ok-passphrase-out').addEventListener('click', closePassphraseOutModal);
  document.getElementById('passphrase-out-modal').addEventListener('click', (e) => {
    if (e.target.id === 'passphrase-out-modal') closePassphraseOutModal();
  });

  document.getElementById('btn-copy-passphrase').addEventListener('click', () => {
    const ta = document.getElementById('passphrase-out-text');
    const txt = ta.value;
    const markCopied = () => {
      Sound.playClick(700);
      document.getElementById('passphrase-copy-msg').classList.remove('hidden');
      showToast('あいことばをコピーしました');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(markCopied).catch(() => {
        ta.select();
        try { document.execCommand('copy'); } catch (_) {}
        markCopied();
      });
    } else {
      ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      markCopied();
    }
  });

  // 下書き管理＆CSV読込ハンドラ
  const closeDraftsModal = () => document.getElementById('drafts-modal').classList.add('hidden');
  document.getElementById('btn-close-drafts').addEventListener('click', closeDraftsModal);
  document.getElementById('btn-ok-drafts').addEventListener('click', closeDraftsModal);
  document.getElementById('drafts-modal').addEventListener('click', (e) => {
    if (e.target.id === 'drafts-modal') closeDraftsModal();
  });
  document.getElementById('btn-drafts-csv-save').addEventListener('click', () => {
    Sound.playClick(620);
    if (state.appMode === 'custom_test') Creator.syncFromLiveTrains(currentTrains());
    triggerCSVExport(ShareCodec.cloneDraft(Creator.getDraft()));
  });
  document.getElementById('btn-drafts-csv-load').addEventListener('click', () => {
    Sound.playClick(580);
    closeDraftsModal();
    csvFileInput.value = '';
    csvFileInput.click();
  });

  csvFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = ShareCodec.importDraftCSV(String(reader.result || ''));
      if (!res.ok) {
        Sound.playLockedBeep();
        showAlert('⚠️ CSV読み込みエラー', res.error);
        return;
      }
      Sound.playClick(660);
      applyAppLayoutMode('creator');
      Creator.setDraft(res.draft, 3);
      showToast('編集データ(CSV)を復元しました');
    };
    reader.onerror = () => {
      Sound.playLockedBeep();
      showAlert('⚠️ CSV読み込みエラー', 'ファイルの読み込みに失敗しました。');
    };
    reader.readAsText(file, 'utf-8');
  });

  const closeAlertModal = () => document.getElementById('alert-modal').classList.add('hidden');
  document.getElementById('btn-close-alert').addEventListener('click', closeAlertModal);
  document.getElementById('btn-ok-alert').addEventListener('click', closeAlertModal);
  document.getElementById('alert-modal').addEventListener('click', (e) => {
    if (e.target.id === 'alert-modal') closeAlertModal();
  });

  // クリア祝福モーダル
  document.getElementById('btn-clear-close').addEventListener('click', () => els.clearModal.classList.add('hidden'));
  document.getElementById('btn-clear-watch').addEventListener('click', () => {
    els.clearModal.classList.add('hidden');
    setPlaying(true);
  });
  els.btnClearNext.addEventListener('click', () => {
    const nextId = currentStage().nextStageId;
    els.clearModal.classList.add('hidden');
    if (nextId) {
      Sound.playClick(640);
      switchStage(nextId);
    }
  });
  els.clearModal.addEventListener('click', (e) => { if (e.target === els.clearModal) els.clearModal.classList.add('hidden'); });

  /* =========================================================================
   * 6. リサイズ監視 ＆ メインアニメーションループ
   * ========================================================================= */
  let lastTs = performance.now();

  function tick(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;

    state.pulsePhase += dt * 5.2;
    if (state.overtakeSoundCooldown > 0) {
      state.overtakeSoundCooldown = Math.max(0, state.overtakeSoundCooldown - dt);
    }

    let needRedrawDiagram = isPlayViewport() && (evaluation.conflicts.length > 0 || state.focusHighlight !== null);
    let needRedrawRoute = false;

    if (state.isPlaying && isPlayViewport()) {
      const cyc = getCycle(currentStage());
      const speedScale = cyc >= 120 ? 3.4 : 2.2;
      state.simTime = modCycle(state.simTime + dt * speedScale * state.simSpeed, cyc);
      UI.updateClockBadge(true, state.simTime);
      needRedrawDiagram = true;
      needRedrawRoute = !state.collapsed.routemap;
    }

    if (needRedrawDiagram) drawDiagram();
    if (needRedrawRoute) drawRouteMap();

    requestAnimationFrame(tick);
  }

  const handleResize = () => {
    if (!isPlayViewport()) return;
    drawRouteMap();
    drawDiagram();
  };
  window.addEventListener('resize', handleResize);
  if (typeof ResizeObserver !== 'undefined' && els.diagramWrap) {
    let resizeRaf = 0;
    const ro = new ResizeObserver(() => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        handleResize();
      });
    });
    ro.observe(els.diagramWrap);
  }

  // 初期起動（トップ画面を表示、初期速度 1.5x・設定復元）
  UI.setSpeedButtonUI(state.simSpeed);
  syncAudioUI({ autoStartBgm: false });
  applyDarkMode(state.darkMode);
  applyDisplayMode(state.displayMode);
  applyCollapsedStates();
  renderTabs();
  openTopScreen();
  requestAnimationFrame(tick);
});
