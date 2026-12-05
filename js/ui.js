(function (global) {
  'use strict';

  /* =========================================================================
   * UIレンダリング（2階層タブ・条件バー・診断窓・フィルタ・下段パネル・モーダル）
   * ========================================================================= */
  const {
    CATEGORIES,
    STAGE_ORDER,
    STAGES,
    MAX_DWELL_EXT,
    TRAIN_TYPE_META
  } = global.SujiyaData;
  const {
    formatMMSS,
    formatShortMS,
    getTrainDir,
    isFreightOnlySiding,
    canTrainSidingAt
  } = global.SujiyaEngine;

  let els = null;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function init() {
    els = {
      appVerBadge: document.getElementById('app-ver-badge'),
      rulesVerBadge: document.getElementById('rules-ver-badge'),
      aboutVerBadge: document.getElementById('about-ver-badge'),
      headerClearPill: document.getElementById('header-clear-pill'),
      topClearPill: document.getElementById('top-clear-pill'),
      topStageGroups: document.getElementById('top-stage-groups'),
      stageNavSummary: document.getElementById('stage-nav-summary'),
      bottomPanelSummary: document.getElementById('bottom-panel-summary'),
      stageSubtabs: document.getElementById('stage-subtabs'),
      condGrid: document.getElementById('cond-grid'),
      btnDiag: document.getElementById('btn-diag'),
      diagBtnIcon: document.getElementById('diag-btn-icon'),
      diagBtnLabel: document.getElementById('diag-btn-label'),
      diagCountBadge: document.getElementById('diag-count-badge'),
      diagBtnSub: document.getElementById('diag-btn-sub'),
      diagBackdrop: document.getElementById('diag-backdrop'),
      diagWinBody: document.getElementById('diag-win-body'),
      routemapCaption: document.getElementById('routemap-caption'),
      simClockBadge: document.getElementById('sim-clock-badge'),
      routemapCanvas: document.getElementById('routemap-canvas'),
      diagramWrap: document.getElementById('diagram-wrap'),
      diagramCanvas: document.getElementById('diagram-canvas'),

      filterPills: document.getElementById('filter-pills'),
      btnZoom: document.getElementById('btn-zoom'),
      trainSelector: document.getElementById('train-selector'),
      editArea: document.getElementById('edit-area'),
      lockedPanel: document.getElementById('locked-panel'),
      lockedSub: document.getElementById('locked-sub'),
      nonePanel: document.getElementById('none-panel'),
      ctrlTrainLabel: document.getElementById('ctrl-train-label'),
      ctrlDepVal: document.getElementById('ctrl-dep-val'),
      sidingRow: document.getElementById('siding-row'),

      rulesModal: document.getElementById('rules-modal'),
      hintModal: document.getElementById('hint-modal'),
      hintConfirmModal: document.getElementById('hint-confirm-modal'),
      hintTitle: document.getElementById('hint-title'),
      hintBody: document.getElementById('hint-body'),
      btnNextHint: document.getElementById('btn-next-hint'),
      clearModal: document.getElementById('clear-modal'),
      clearStars: document.getElementById('clear-stars'),
      clearBadge: document.getElementById('clear-badge'),
      clearTitle: document.getElementById('clear-title'),
      clearDesc: document.getElementById('clear-desc'),
      clearMetrics: document.getElementById('clear-metrics'),
      btnClearNext: document.getElementById('btn-clear-next'),
      resetModal: document.getElementById('reset-modal'),
      resetModalDesc: document.getElementById('reset-modal-desc'),
      settingsModal: document.getElementById('settings-modal'),
      aboutModal: document.getElementById('about-modal'),

      btnPlay: document.getElementById('btn-play'),
      btnPlayIcon: document.getElementById('btn-play-icon'),
      btnPlayText: document.getElementById('btn-play-text'),
      btnSpeed: document.getElementById('btn-speed'),
      btnSound: document.getElementById('btn-sound')
    };
    return els;
  }

  function syncVersion(version) {
    if (!els) return;
    if (els.appVerBadge) els.appVerBadge.textContent = version;
    if (els.rulesVerBadge) els.rulesVerBadge.textContent = version;
    if (els.aboutVerBadge) els.aboutVerBadge.textContent = version;
  }

  function updateCategoryProgress(state) {
    let totalCleared = 0;
    let totalStars = 0;
    for (const sid of STAGE_ORDER) {
      totalStars += (state.bestStars[sid] || 0);
    }
    for (const cat of CATEGORIES) {
      const cleared = cat.stageIds.filter(id => (state.bestStars[id] || 0) >= 2).length;
      totalCleared += cleared;
      const el = document.getElementById(`cat-prog-${cat.id}`);
      if (el) el.textContent = `${cleared}/${cat.stageIds.length}`;
    }

    const starTxt = `★${totalStars}/${STAGE_ORDER.length * 3}`;
    if (els.headerClearPill) {
      els.headerClearPill.textContent = starTxt;
      els.headerClearPill.className = `clear-count-pill mono ${
        totalCleared === STAGE_ORDER.length ? 'all-clear' : (totalStars > 0 ? 'has-clear' : '')
      }`;
    }
    if (els.topClearPill) {
      els.topClearPill.textContent = starTxt;
    }
  }

  function renderHeaderAndTabs(state, onSelectStage) {
    updateCategoryProgress(state);

    document.querySelectorAll('.cat-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cat === state.categoryId);
    });

    const activeCat = CATEGORIES.find(c => c.id === state.categoryId) || CATEGORIES[0];
    const subCols = Math.max(1, Math.min(6, activeCat.stageIds.length));
    els.stageSubtabs.className = `stage-subtabs cols-${subCols}`;
    els.stageSubtabs.innerHTML = '';

    for (const sid of activeCat.stageIds) {
      const st = STAGES[sid];
      const stars = state.bestStars[sid] || 0;
      const btn = document.createElement('button');
      btn.className = `stage-btn ${state.stageId === sid ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="stage-btn-name">${st.tabLabel}</span>
        <span class="stage-btn-stars ${stars > 0 ? 'earned' : ''}">${stars === 3 ? '★★★' : (stars === 2 ? '★★' : '—')}</span>
      `;
      btn.addEventListener('click', () => {
        if (onSelectStage) onSelectStage(sid);
      });
      els.stageSubtabs.appendChild(btn);
    }

    if (els.stageNavSummary) {
      const curSt = STAGES[state.stageId];
      els.stageNavSummary.textContent = curSt ? `${activeCat.label} ／ ${curSt.tabLabel}` : 'ステージ選択';
    }
  }

  function renderTopScreen(state, onSelectStage) {
    updateCategoryProgress(state);
    if (!els.topStageGroups) return;
    els.topStageGroups.innerHTML = '';

    for (const cat of CATEGORIES) {
      const cleared = cat.stageIds.filter(id => (state.bestStars[id] || 0) >= 2).length;
      const card = document.createElement('div');
      card.className = 'top-cat-card';
      card.dataset.cat = cat.id;
      card.innerHTML = `
        <div class="top-cat-head">
          <span class="top-cat-name">${cat.label}</span>
          <span class="top-cat-prog mono">${cleared}/${cat.stageIds.length}</span>
        </div>
      `;

      const grid = document.createElement('div');
      grid.className = `top-stage-grid cols-${cat.stageIds.length}`;
      for (const sid of cat.stageIds) {
        const st = STAGES[sid];
        const stars = state.bestStars[sid] || 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `top-stage-btn ${stars >= 2 ? 'is-cleared' : ''}`;
        btn.dataset.stageId = sid;
        btn.innerHTML = `
          <div class="top-stage-top">
            <span class="top-stage-name">${st.tabLabel}</span>
            <span class="top-stage-stars mono ${stars > 0 ? 'earned' : ''}">${stars === 3 ? '★★★' : (stars === 2 ? '★★' : '—')}</span>
          </div>
          <div class="top-stage-desc">${st.topDesc || ''}</div>
        `;
        btn.addEventListener('click', () => {
          if (onSelectStage) onSelectStage(sid);
        });
        grid.appendChild(btn);
      }

      card.appendChild(grid);
      els.topStageGroups.appendChild(card);
    }
  }

  function renderConditionChips(evaluation) {
    const visibleDurs = (evaluation.durationResults || []).filter(r => !r.cond.star3Only);
    const fleetRes = evaluation.fleetResult;
    const totalChips = 1 + evaluation.conditionResults.length + visibleDurs.length + (fleetRes ? 1 : 0);
    els.condGrid.className = `cond-grid cols-${Math.min(6, Math.max(2, totalChips))}`;

    const conflictOk = evaluation.conflicts.length === 0;
    let html = `
      <div class="cond-chip ${conflictOk ? 'ok' : 'ng'}">
        <div class="cond-head"><span>安全違反</span><span>${conflictOk ? '✓' : '×'}</span></div>
        <div class="cond-val mono">${evaluation.conflicts.length}件</div>
      </div>
    `;

    for (const res of evaluation.conditionResults) {
      const mark = (res.cond.maxStar3 < res.cond.maxClear && res.okStar3) ? '★3' : (res.okClear ? '✓' : '!');
      html += `
        <div class="cond-chip ${res.okClear ? 'ok' : 'ng'}">
          <div class="cond-head"><span>${res.cond.shortLabel}(${res.worstStationName})</span><span>${mark}</span></div>
          <div class="cond-val mono">${formatShortMS(res.maxWait)}<small>/${formatShortMS(res.cond.maxClear)}</small></div>
        </div>
      `;
    }

    for (const res of visibleDurs) {
      const mark = (res.cond.maxStar3 < res.cond.maxClear && res.okStar3) ? '★3' : (res.okClear ? '✓' : '!');
      html += `
        <div class="cond-chip ${res.okClear ? 'ok' : 'ng'}">
          <div class="cond-head"><span>${res.cond.shortLabel}</span><span>${mark}</span></div>
          <div class="cond-val mono">${formatShortMS(res.maxDur)}<small>/${formatShortMS(res.cond.maxClear)}</small></div>
        </div>
      `;
    }

    if (fleetRes) {
      const mark = (fleetRes.rule.maxStar3 < fleetRes.rule.maxClear && fleetRes.okStar3)
        ? '★3'
        : (fleetRes.okClear ? '✓' : '!');
      html += `
        <div class="cond-chip ${fleetRes.okClear ? 'ok' : 'ng'}">
          <div class="cond-head"><span>運用</span><span>${mark}</span></div>
          <div class="cond-val mono">${fleetRes.fleetCount}<small>/${fleetRes.rule.maxClear}編</small></div>
        </div>
      `;
    }
    els.condGrid.innerHTML = html;

    const severeCats = new Set(['cross', 'single', 'shared', 'safety']);
    const blockingCats = new Set(['cross', 'single', 'shared', 'safety', 'fleet', 'wait']);
    const blocking = evaluation.issues.filter(it => blockingCats.has(it.category));
    const hasSafety = blocking.some(it => severeCats.has(it.category));

    if (blocking.length > 0) {
      els.btnDiag.className = `btn-diag ${hasSafety ? 'has-error' : 'has-warn'}`;
      els.diagBtnIcon.textContent = '🔍';
      els.diagBtnLabel.textContent = '何がダメ？';
      els.diagCountBadge.textContent = String(blocking.length);
      els.diagCountBadge.classList.remove('hidden');
      els.diagBtnSub.textContent = '詳細を見る';
    } else {
      els.btnDiag.className = 'btn-diag all-ok';
      els.diagBtnIcon.textContent = '✓';
      els.diagBtnLabel.textContent = '問題なし';
      els.diagCountBadge.classList.add('hidden');
      els.diagBtnSub.textContent = evaluation.isStar3 ? '★3達成!' : '★3のコツ';
    }
  }

  function renderDiagWindow(evaluation, onSelectIssue) {
    els.diagWinBody.innerHTML = '';

    if (evaluation.issues.length === 0) {
      const okDiv = document.createElement('div');
      okDiv.className = 'diag-item cat-perfect';
      okDiv.innerHTML = `
        <div class="diag-item-head"><span class="diag-tag ok">✓ PERFECT</span></div>
        <div class="diag-item-text">安全違反も待ち時間・所要時間・運用オーバーもゼロ！★3パーフェクトダイヤです。</div>
        <div class="diag-item-sub">「▶ 運行テスト」を押して列車の流れを楽しみましょう。</div>
      `;
      els.diagWinBody.appendChild(okDiv);
      return;
    }

    const groups = [
      { cat: 'cross',  title: '【平面交差】' },
      { cat: 'single', title: '【単線衝突】' },
      { cat: 'shared', title: '【中線重複】' },
      { cat: 'safety', title: '【安全違反】' },
      { cat: 'fleet',  title: '【運用オーバー】' },
      { cat: 'wait',   title: '【待ち時間・所要時間オーバー】' },
      { cat: 'star3',  title: '【★3チャレンジ（利便性・効率化）】' }
    ];

    const severeCats = new Set(['cross', 'single', 'shared', 'safety']);
    for (const grp of groups) {
      const list = evaluation.issues.filter(it => it.category === grp.cat);
      if (list.length === 0) continue;

      const head = document.createElement('div');
      head.className = 'diag-group-title';
      head.textContent = grp.title;
      els.diagWinBody.appendChild(head);

      for (const item of list) {
        const btn = document.createElement('button');
        const tagCls = severeCats.has(item.category) ? 'safety' : (item.category === 'star3' ? 'star3' : 'wait');
        btn.className = `diag-item cat-${tagCls}`;
        const jumpLabel = item.targetTrainId ? `${item.targetTrainId}を選択＆強調 →` : '場所を強調 →';

        btn.innerHTML = `
          <div class="diag-item-head">
            <span class="diag-tag ${tagCls}">${escapeHtml(item.tag)}</span>
            <span class="diag-jump">${escapeHtml(jumpLabel)}</span>
          </div>
          <div class="diag-item-text">${escapeHtml(item.text)}</div>
          ${item.sub ? `<div class="diag-item-sub mono">${escapeHtml(item.sub)}</div>` : ''}
        `;

        btn.addEventListener('click', () => {
          if (onSelectIssue) onSelectIssue(item);
        });

        els.diagWinBody.appendChild(btn);
      }
    }
  }

  function openDiagWindow(evaluation, onSelectIssue) {
    renderDiagWindow(evaluation, onSelectIssue);
    els.diagBackdrop.classList.remove('hidden');
  }

  function closeDiagWindow() {
    els.diagBackdrop.classList.add('hidden');
  }

  function isDiagWindowOpen() {
    return !els.diagBackdrop.classList.contains('hidden');
  }

  function renderFilterBar(stage, state, { onChangeDir, onToggleType, onShowAll }) {
    els.filterPills.innerHTML = '';

    if (stage.bidirectional) {
      const dirSeg = document.createElement('div');
      dirSeg.className = 'dir-seg';
      const dirs = [
        { id: 'down', label: '下り' },
        { id: 'up',   label: '上り' },
        { id: 'both', label: '両方' }
      ];
      for (const d of dirs) {
        const dBtn = document.createElement('button');
        dBtn.className = `dir-btn ${state.dirFilter === d.id ? 'active' : ''}`;
        dBtn.textContent = d.label;
        dBtn.addEventListener('click', () => {
          if (onChangeDir) onChangeDir(d.id);
        });
        dirSeg.appendChild(dBtn);
      }
      els.filterPills.appendChild(dirSeg);
    }

    const allOn = stage.types.every(t => state.typeFilter[t]) && (!stage.bidirectional || state.dirFilter === 'both');

    for (const t of stage.types) {
      const m = TRAIN_TYPE_META[t];
      const label = (stage.typeLabels && stage.typeLabels[t]) || m.label;
      const on = state.typeFilter[t];
      const btn = document.createElement('button');
      btn.className = `filter-btn ${on ? m.activeCls : ''}`;
      btn.innerHTML = `<span class="dot" style="background:${m.color};opacity:${on ? 1 : 0.35}"></span><span>${label}</span>`;
      btn.addEventListener('click', () => {
        if (onToggleType) onToggleType(t);
      });
      els.filterPills.appendChild(btn);
    }

    const allBtn = document.createElement('button');
    allBtn.className = `filter-btn ${allOn ? 'active-all' : ''}`;
    allBtn.textContent = '全表示';
    allBtn.addEventListener('click', () => {
      if (onShowAll) onShowAll();
    });
    els.filterPills.appendChild(allBtn);

    els.btnZoom.classList.toggle('zoomed', state.zoomed);
    els.btnZoom.textContent = state.zoomed ? '🔍 全体' : '🔍 拡大';
  }

  function renderControlPanel(stage, trains, selectedTrain, isTrainInteractive, { onSelectTrain, onAdjustDwell }) {
    const visibleTrains = trains.filter(t => isTrainInteractive(t));

    els.trainSelector.innerHTML = '';
    if (visibleTrains.length === 0) {
      els.trainSelector.innerHTML = '<div class="empty-filter-msg">表示フィルタがすべてOFFです（上のボタンでONにしてください）</div>';
    } else {
      for (const tr of visibleTrains) {
        const isSel = selectedTrain && tr.id === selectedTrain.id;
        const btn = document.createElement('button');
        btn.className = `train-chip ${isSel ? 'selected' : ''}`;
        btn.style.borderColor = isSel ? tr.color : '';
        btn.style.backgroundColor = isSel ? tr.light : '';

        const totalDwell = Object.entries(tr.dwells || {}).reduce((acc, [sKey, v]) => {
          const sIdx = Number(sKey);
          return canTrainSidingAt(tr, stage, sIdx) ? acc + (Number(v) || 0) : acc;
        }, 0);
        const subTxt = tr.locked
          ? '固定'
          : (totalDwell > 0 ? `+${formatShortMS(totalDwell)}` : formatShortMS(tr.depA));
        const dir = getTrainDir(tr);
        const dirBadgeHtml = stage.bidirectional
          ? `<span class="train-chip-badge ${dir === 'up' ? 'dir-up' : 'dir-down'}">${dir === 'up' ? '上' : '下'}</span>`
          : '';
        const badgeHtml = tr.badge ? `<span class="train-chip-badge">${escapeHtml(tr.badge)}</span>` : '';

        btn.innerHTML = `
          <div class="train-chip-top">
            <span class="train-chip-dot" style="background:${tr.color}"></span>
            <span>${tr.locked ? '🔒' : ''}${escapeHtml(tr.short)}</span>
            ${dirBadgeHtml}
            ${badgeHtml}
          </div>
          <div class="train-chip-sub mono">${subTxt}</div>
        `;
        btn.addEventListener('click', () => {
          if (onSelectTrain) onSelectTrain(tr);
        });
        els.trainSelector.appendChild(btn);
      }
    }

    if (!selectedTrain) {
      els.editArea.classList.add('hidden');
      els.lockedPanel.classList.add('hidden');
      els.nonePanel.classList.remove('hidden');
      if (els.bottomPanelSummary) els.bottomPanelSummary.textContent = '🚃 列車選択・時刻調整';
      return;
    }

    const originStationName = stage.stations[selectedTrain.route[0]];
    if (els.bottomPanelSummary) {
      els.bottomPanelSummary.textContent = `🚃 ${selectedTrain.short} ${originStationName}発 ${formatMMSS(selectedTrain.depA)}`;
    }
    if (selectedTrain.locked) {
      els.editArea.classList.add('hidden');
      els.lockedPanel.classList.remove('hidden');
      els.nonePanel.classList.add('hidden');
      els.lockedSub.textContent = selectedTrain.lockedDesc || `${selectedTrain.short}：${originStationName}発 ${formatMMSS(selectedTrain.depA)}`;
      return;
    }

    els.editArea.classList.remove('hidden');
    els.lockedPanel.classList.add('hidden');
    els.nonePanel.classList.add('hidden');

    els.ctrlTrainLabel.textContent = `${selectedTrain.short}${selectedTrain.badge ? `(${selectedTrain.badge})` : ''} ${originStationName}駅発`;
    els.ctrlDepVal.textContent = formatMMSS(selectedTrain.depA);

    els.sidingRow.innerHTML = '';
    if (selectedTrain.noSiding) {
      els.sidingRow.className = 'siding-row cols-1';
      els.sidingRow.innerHTML = `<div class="info-banner express-note">最速特急（待避なし）</div>`;
      return;
    }

    const hasFreightSidings = !!(stage.freightOnlySidings && stage.freightOnlySidings.length > 0);
    const routeSidings = stage.sidingStations.filter(s => {
      const idx = selectedTrain.route.indexOf(s);
      return idx > 0 && idx < selectedTrain.route.length - 1;
    });
    const displaySidings = hasFreightSidings
      ? routeSidings
      : routeSidings.filter(s => canTrainSidingAt(selectedTrain, stage, s));

    if (displaySidings.length > 0) {
      els.sidingRow.className = `siding-row cols-${Math.min(3, displaySidings.length)}`;
      for (const sIdx of displaySidings) {
        const canSide = canTrainSidingAt(selectedTrain, stage, sIdx);
        const isFrOnly = isFreightOnlySiding(stage, sIdx);
        const val = (selectedTrain.dwells && selectedTrain.dwells[sIdx]) || 0;
        const stName = stage.stations[sIdx];

        const card = document.createElement('div');
        card.className = canSide ? 'siding-card' : 'siding-card freight-disabled';

        const minusBtn = document.createElement('button');
        minusBtn.className = 'siding-pm';
        minusBtn.textContent = '−';
        minusBtn.disabled = !canSide || val <= 0;
        if (canSide) {
          minusBtn.addEventListener('click', () => {
            if (onAdjustDwell) onAdjustDwell(sIdx, -1);
          });
        }

        const mid = document.createElement('div');
        mid.className = 'siding-mid';
        const valText = canSide
          ? (val > 0 ? '+' + formatShortMS(val) : 'なし')
          : (isFrOnly ? '貨物専用' : '待避不可');
        mid.innerHTML = `
          <div class="siding-mid-lbl">${escapeHtml(stName)}駅待避</div>
          <div class="siding-mid-val mono">${escapeHtml(valText)}</div>
        `;

        const plusBtn = document.createElement('button');
        plusBtn.className = 'siding-pm';
        plusBtn.textContent = '＋';
        plusBtn.disabled = !canSide || val >= MAX_DWELL_EXT;
        if (canSide) {
          plusBtn.addEventListener('click', () => {
            if (onAdjustDwell) onAdjustDwell(sIdx, 1);
          });
        }

        card.append(minusBtn, mid, plusBtn);
        els.sidingRow.appendChild(card);
      }
    } else {
      els.sidingRow.className = 'siding-row cols-1';
      els.sidingRow.innerHTML = `<div class="info-banner express-note">この列車は待避駅を通過するため待避設定なし</div>`;
    }
  }

  function showClearModal(stage, evaluation, rank) {
    const isS3 = rank === 3;
    els.clearStars.innerHTML = isS3
      ? '<span class="star-anim" style="animation-delay:0s">★</span><span class="star-anim" style="animation-delay:0.08s">★</span><span class="star-anim" style="animation-delay:0.16s">★</span>'
      : '<span class="star-anim" style="animation-delay:0s">★</span><span class="star-anim" style="animation-delay:0.08s">★</span><span style="opacity:0.25">★</span>';
    els.clearStars.style.color = isS3 ? '#f59e0b' : '#10b981';

    els.clearBadge.className = `clear-badge ${isS3 ? 's3' : 's2'}`;
    els.clearBadge.textContent = isS3 ? '★★★ PERFECT CLEAR!' : '★★ STAGE CLEAR!';
    els.clearTitle.textContent = `${stage.title} クリア！`;
    if (stage.isCustom && !stage.isPassphrasePlay) {
      els.clearDesc.textContent = `テストプレイ認証（★${rank}）完了！右上の「🔓 あいことば発行」から問題を共有できます。`;
    } else if (stage.isPassphrasePlay) {
      els.clearDesc.textContent = `オリジナル問題（作者記録：★${stage.authorStar || 2}）を見事クリアしました！`;
    } else {
      els.clearDesc.textContent = isS3
        ? 'お見事！理論値に迫る美しいスジが完成しました。'
        : 'すべてのクリア条件を達成しました！さらに詰めて★3も狙ってみましょう。';
    }

    const metricsHtml = evaluation.conditionResults.map(res => `
      <div>
        <div class="metric-lbl">${res.cond.shortLabel}最大(${res.worstStationName})</div>
        <div class="metric-val mono" style="color:${res.okStar3 ? '#059669' : '#0284c7'}">${formatShortMS(res.maxWait)}</div>
      </div>
    `);
    for (const res of (evaluation.durationResults || [])) {
      metricsHtml.push(`
        <div>
          <div class="metric-lbl">${res.cond.shortLabel}</div>
          <div class="metric-val mono" style="color:${res.okStar3 ? '#059669' : '#0284c7'}">${formatShortMS(res.maxDur)}</div>
        </div>
      `);
    }
    if (evaluation.fleetResult) {
      const fr = evaluation.fleetResult;
      metricsHtml.push(`
        <div>
          <div class="metric-lbl">使用編成</div>
          <div class="metric-val mono" style="color:${fr.okStar3 ? '#059669' : '#0284c7'}">${fr.fleetCount}編成</div>
        </div>
      `);
    }
    if (stage.transferRule) {
      metricsHtml.push(`
        <div>
          <div class="metric-lbl">緩急接続</div>
          <div class="metric-val mono" style="color:${evaluation.transferOk ? '#059669' : '#d97706'}">${evaluation.transfers.length}/${stage.transferRule.minCount}回</div>
        </div>
      `);
    }
    els.clearMetrics.innerHTML = metricsHtml.join('');

    if (stage.nextStageId) {
      els.btnClearNext.classList.remove('hidden');
      els.btnClearNext.textContent = stage.nextLabel || '次のステージへ進む →';
    } else {
      els.btnClearNext.classList.add('hidden');
    }
    els.clearModal.classList.remove('hidden');
  }

  function renderHintModal(stage, hintLevel) {
    els.hintTitle.textContent = `💡 ヒント（${stage.title}）`;
    els.hintBody.innerHTML = '';
    for (const h of stage.hints.slice(0, hintLevel)) {
      const box = document.createElement('div');
      box.className = 'rule-item amber';
      const tEl = document.createElement('div');
      tEl.className = 'rule-item-title';
      tEl.textContent = h.title || '';
      const bEl = document.createElement('div');
      bEl.textContent = h.body || '';
      box.append(tEl, bEl);
      els.hintBody.appendChild(box);
    }
    els.btnNextHint.classList.toggle('hidden', hintLevel >= stage.hints.length);
  }

  function setPlayingUI(flag, simTime) {
    els.btnPlay.classList.toggle('playing', flag);
    els.btnPlayIcon.textContent = flag ? '■' : '▶';
    els.btnPlayText.textContent = flag ? '停止' : '運行テスト';
    els.simClockBadge.classList.toggle('running', flag);
    if (!flag) {
      els.simClockBadge.textContent = `停止中 ${formatMMSS(simTime)}`;
    }
  }

  function updateClockBadge(isPlaying, simTime) {
    els.simClockBadge.textContent = `${isPlaying ? '運行中' : '停止中'} ${formatMMSS(simTime)}`;
  }

  function setRouteCaption(text) {
    els.routemapCaption.textContent = text;
  }

  function setSoundButtonUI(audioOn) {
    els.btnSound.textContent = audioOn ? '🔊' : '🔇';
  }

  function setSpeedButtonUI(simSpeed) {
    els.btnSpeed.textContent = `${simSpeed}x`;
  }

  global.SujiyaUI = {
    init,
    getEls: () => els,
    syncVersion,
    renderHeaderAndTabs,
    renderTopScreen,
    renderConditionChips,
    renderDiagWindow,
    openDiagWindow,
    closeDiagWindow,
    isDiagWindowOpen,
    renderFilterBar,
    renderControlPanel,
    showClearModal,
    renderHintModal,
    setPlayingUI,
    updateClockBadge,
    setRouteCaption,
    setSoundButtonUI,
    setSpeedButtonUI
  };
})(window);
