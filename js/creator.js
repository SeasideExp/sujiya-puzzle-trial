(function (global) {
  'use strict';

  /* =========================================================================
   * クイズ作問エディタ（4ステップUI：ベース選択・路線設備・列車条件・検証）
   * ========================================================================= */
  const Data = global.SujiyaData;
  const Engine = global.SujiyaEngine;
  const Sound = global.SujiyaSound;
  const Codec = global.SujiyaShareCodec;

  const {
    STAGE_ORDER,
    STAGES,
    TRAIN_TYPE_META
  } = Data;

  const {
    formatShortMS,
    formatMMSS,
    modCycle
  } = Engine;

  const {
    TITLE_PRE,
    TITLE_POST,
    MAX_DRAFTS,
    createBlankDraft,
    cloneDraft,
    cloneStageToDraft,
    getDraftTitle,
    validateCustomDraft,
    loadDraftSlots,
    upsertDraftSlot,
    deleteDraftSlot
  } = Codec;

  let containerEl = null;
  let step = 1;
  let draft = createBlankDraft();
  let callbacks = {};
  let selectedCloneStageId = 'intro';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function init(el, cbs) {
    containerEl = el;
    callbacks = cbs || {};
    const slots = loadDraftSlots();
    if (slots.length > 0) {
      draft = cloneDraft(slots[0]);
    } else {
      draft = createBlankDraft();
    }
  }

  function getDraft() {
    return draft;
  }

  function setDraft(nextDraft, targetStep = 1) {
    draft = cloneDraft(nextDraft);
    step = targetStep;
    render();
  }

  function markModified() {
    draft.isVerified = false;
    draft.authorStar = 0;
    draft.updatedAt = Date.now();
  }

  function syncFromLiveTrains(liveTrains) {
    if (!liveTrains || !draft.trains) return;
    for (const ltr of liveTrains) {
      const dt = draft.trains.find(t => t.id === ltr.id);
      if (dt) {
        dt.depA = ltr.depA;
        dt.dwells = { ...(ltr.dwells || {}) };
      }
    }
    draft.updatedAt = Date.now();
  }

  function setVerifiedResult(isClear, starRank) {
    if (isClear) {
      draft.isVerified = true;
      draft.authorStar = starRank;
    } else {
      draft.isVerified = false;
      draft.authorStar = 0;
    }
  }

  function rebuildStationLetters(targetCount) {
    const cur = draft.stations;
    const next = [];
    for (let i = 0; i < targetCount; i++) {
      if (cur[i]) {
        next.push({ ...cur[i], idx: i, name: String.fromCharCode(65 + i) });
      } else {
        next.push({ idx: i, name: String.fromCharCode(65 + i), equip: 'none', singleNext: false });
      }
    }
    next[0].equip = 'none';
    next[targetCount - 1].equip = 'none';
    next[targetCount - 1].singleNext = false;
    draft.stations = next;

    if (draft.branchFrom >= targetCount - 1) {
      draft.branchFrom = Math.max(1, targetCount - 2);
    }
    for (const tr of draft.trains) {
      if (tr.endStation >= targetCount - 1) {
        tr.endStation = Math.max(2, targetCount - 2);
      }
      if (tr.dwells) {
        for (const k of Object.keys(tr.dwells)) {
          const sIdx = Number(k);
          if (sIdx <= 0 || sIdx >= targetCount - 1) delete tr.dwells[k];
        }
      }
    }
    if (!draft.stations.some(s => s.equip === 'pass' || s.equip === 'shared')) {
      draft.goals.minTransfers = 0;
    }
  }

  function generateTrainId(type, dir) {
    const pfxMap = { local: 'L', semi: 'S', express: 'E', rapid: 'R', freight: 'F' };
    const pfx = (draft.bidirectional && dir === 'up' ? 'U' : '') + (pfxMap[type] || 'T');
    let num = 1;
    const existing = new Set(draft.trains.map(t => t.id));
    while (existing.has(`${pfx}${num}`)) num++;
    return `${pfx}${num}`;
  }

  function equipLabel(eq) {
    if (eq === 'pass') return '待';
    if (eq === 'freight') return '貨';
    if (eq === 'shared') return '中';
    return '通';
  }

  function equipTitle(eq) {
    if (eq === 'pass') return '旅客待避';
    if (eq === 'freight') return '貨物中線';
    if (eq === 'shared') return '共用中線';
    return '通常駅';
  }

  function tryEnterTestPlay() {
    const v = validateCustomDraft(draft);
    if (!v.ok) {
      Sound.playLockedBeep();
      render();
      const box = containerEl.querySelector('#creator-val-box');
      if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    Sound.playClick(640);
    if (callbacks.onStartTestPlay) callbacks.onStartTestPlay(cloneDraft(draft));
  }

  /* ==================== ステップ別描画 ==================== */
  function render() {
    if (!containerEl) return;
    const val = validateCustomDraft(draft);
    const titleStr = getDraftTitle(draft);
    const slots = loadDraftSlots();

    containerEl.innerHTML = `
      <div class="creator-topbar">
        <div class="creator-title-row">
          <div class="creator-title-text">✏️ ${titleStr}</div>
          <span class="creator-ver-pill ${draft.isVerified ? 'verified' : ''}">
            ${draft.isVerified ? `🔓 ★${draft.authorStar}認証済` : '🔒 未認証'}
          </span>
        </div>
        <div class="creator-io-row">
          <button type="button" id="cr-btn-drafts" class="cr-mini-btn">📚 下書き(${slots.length}/${MAX_DRAFTS})</button>
          <button type="button" id="cr-btn-save-slot" class="cr-mini-btn">💾 下書き保存</button>
          <button type="button" id="cr-btn-csv-export" class="cr-mini-btn">📤 保存(CSV)</button>
          <button type="button" id="cr-btn-csv-import" class="cr-mini-btn">📥 読込(CSV)</button>
        </div>
      </div>

      <div class="creator-stepper">
        <button type="button" class="cr-step-btn ${step === 1 ? 'active' : ''}" data-step="1">1.ベース</button>
        <button type="button" class="cr-step-btn ${step === 2 ? 'active' : ''}" data-step="2">2.路線･設備</button>
        <button type="button" class="cr-step-btn ${step === 3 ? 'active' : ''}" data-step="3">3.列車･条件</button>
        <button type="button" class="cr-step-btn ${val.ok ? '' : 'blocked'}" data-step="4">4.テスト＆発行</button>
      </div>

      <div class="creator-body" id="creator-body"></div>

      <div class="creator-footer">
        <button type="button" id="cr-prev-btn" class="btn-sub cr-nav-btn" ${step <= 1 ? 'disabled' : ''}>← 前へ</button>
        <button type="button" id="cr-next-btn" class="btn-play cr-nav-btn">
          ${step < 3 ? '次へ →' : '▶ テストプレイへ (Step 4)'}
        </button>
      </div>
    `;

    // 共通イベント
    containerEl.querySelector('#cr-btn-drafts').addEventListener('click', () => {
      Sound.playClick(560);
      if (callbacks.onOpenDraftsModal) callbacks.onOpenDraftsModal();
    });
    containerEl.querySelector('#cr-btn-save-slot').addEventListener('click', () => {
      upsertDraftSlot(draft);
      Sound.playClick(660);
      render();
      if (callbacks.onToast) callbacks.onToast('下書きスロットに保存しました');
    });
    containerEl.querySelector('#cr-btn-csv-export').addEventListener('click', () => {
      Sound.playClick(620);
      if (callbacks.onExportCSV) callbacks.onExportCSV(cloneDraft(draft));
    });
    containerEl.querySelector('#cr-btn-csv-import').addEventListener('click', () => {
      Sound.playClick(580);
      if (callbacks.onTriggerCSVImport) callbacks.onTriggerCSVImport();
    });

    containerEl.querySelectorAll('.cr-step-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const s = Number(btn.dataset.step);
        if (s === 4) {
          tryEnterTestPlay();
        } else {
          Sound.playClick(560);
          step = s;
          render();
        }
      });
    });

    containerEl.querySelector('#cr-prev-btn').addEventListener('click', () => {
      if (step > 1) {
        Sound.playClick(540);
        step--;
        render();
      }
    });
    containerEl.querySelector('#cr-next-btn').addEventListener('click', () => {
      if (step < 3) {
        Sound.playClick(580);
        step++;
        render();
      } else {
        tryEnterTestPlay();
      }
    });

    const body = containerEl.querySelector('#creator-body');
    if (step === 1) renderStep1(body);
    else if (step === 2) renderStep2(body, val);
    else renderStep3(body, val);
  }

  /* ---------- Step 1: ベース選択・基本設定 ---------- */
  function renderStep1(body) {
    const cloneOpts = STAGE_ORDER.map(id => {
      const s = STAGES[id];
      return `<option value="${id}" ${selectedCloneStageId === id ? 'selected' : ''}>${s.title}</option>`;
    }).join('');

    const preOpts = TITLE_PRE.map((w, i) => `<option value="${i}" ${draft.titlePreIdx === i ? 'selected' : ''}>${w}</option>`).join('');
    const postOpts = TITLE_POST.map((w, i) => `<option value="${i}" ${draft.titlePostIdx === i ? 'selected' : ''}>${w}</option>`).join('');

    body.innerHTML = `
      <div class="cr-card">
        <div class="cr-card-title">1. ベースから新規作成・読込</div>
        <div class="cr-btn-pair">
          <button type="button" id="cr-tpl-blank" class="cr-action-btn">📄 白紙から作成<small>7駅・30分</small></button>
          <button type="button" id="cr-tpl-csv" class="cr-action-btn accent">📂 編集CSV読込<small>作業再開</small></button>
        </div>
        <div class="cr-clone-row">
          <select id="cr-clone-select" class="cr-select">${cloneOpts}</select>
          <button type="button" id="cr-btn-clone" class="cr-mini-btn primary">複製して開始</button>
        </div>
      </div>

      <div class="cr-card">
        <div class="cr-card-title">2. サイクル長・運転方式</div>
        <div class="cr-field-lbl">ダイヤ周期（1サイクル）</div>
        <div class="cr-seg-row cols-3">
          ${[40, 60, 120].map(c => `
            <button type="button" class="cr-seg-btn ${draft.cycle === c ? 'active' : ''}" data-cycle="${c}">
              ${Math.round(c / 2)}分 (${c}マス)
            </button>
          `).join('')}
        </div>

        <div class="cr-field-lbl" style="margin-top:8px;">進行方向・線区</div>
        <div class="cr-seg-row cols-2">
          <button type="button" class="cr-seg-btn ${!draft.bidirectional ? 'active' : ''}" data-bidir="0">片方向（下りのみ）</button>
          <button type="button" class="cr-seg-btn ${draft.bidirectional ? 'active' : ''}" data-bidir="1">上下線（対向・運用）</button>
        </div>
      </div>

      <div class="cr-card">
        <div class="cr-card-title">3. 定型タイトル（あいことば用）＆ 個人メモ</div>
        <div class="cr-title-pickers">
          <select id="cr-pre-title" class="cr-select">${preOpts}</select>
          <select id="cr-post-title" class="cr-select">${postOpts}</select>
        </div>
        <div class="cr-field-lbl" style="margin-top:7px;">個人用メモ（CSV・下書きのみ保存 / あいことばには含まれません）</div>
        <textarea id="cr-memo" class="cr-textarea" rows="2" placeholder="構想メモや調整ポイントを記録...">${escapeHtml(draft.memo || '')}</textarea>
      </div>
    `;

    body.querySelector('#cr-tpl-blank').addEventListener('click', () => {
      Sound.playClick(580);
      draft = createBlankDraft();
      render();
    });
    body.querySelector('#cr-tpl-csv').addEventListener('click', () => {
      Sound.playClick(580);
      if (callbacks.onTriggerCSVImport) callbacks.onTriggerCSVImport();
    });
    const cloneSel = body.querySelector('#cr-clone-select');
    cloneSel.addEventListener('change', () => { selectedCloneStageId = cloneSel.value; });
    body.querySelector('#cr-btn-clone').addEventListener('click', () => {
      Sound.playClick(620);
      draft = cloneStageToDraft(cloneSel.value);
      render();
    });

    body.querySelectorAll('[data-cycle]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextC = Number(btn.dataset.cycle);
        if (draft.cycle === nextC) return;
        draft.cycle = nextC;
        for (const tr of draft.trains) tr.depA = tr.depA % nextC;
        if (draft.goals) {
          if (draft.goals.maxLocalWait > nextC) draft.goals.maxLocalWait = nextC;
          if (draft.goals.maxExpressWait > nextC) draft.goals.maxExpressWait = nextC;
        }
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    body.querySelectorAll('[data-bidir]').forEach(btn => {
      btn.addEventListener('click', () => {
        const flag = btn.dataset.bidir === '1';
        if (draft.bidirectional === flag) return;
        draft.bidirectional = flag;
        if (!flag) {
          draft.crossFlags = 0;
          draft.goals.maxFleet = 0;
          for (const st of draft.stations) {
            st.singleNext = false;
            if (st.equip === 'shared') st.equip = 'pass';
          }
          for (const tr of draft.trains) {
            const wasUp = tr.dir === 'up';
            tr.dir = 'down';
            if (wasUp && /^U/.test(tr.id)) {
              tr.id = generateTrainId(tr.type, 'down');
            }
          }
        }
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    const preSel = body.querySelector('#cr-pre-title');
    const postSel = body.querySelector('#cr-post-title');
    preSel.addEventListener('change', () => {
      draft.titlePreIdx = Number(preSel.value);
      markModified();
      render();
    });
    postSel.addEventListener('change', () => {
      draft.titlePostIdx = Number(postSel.value);
      markModified();
      render();
    });

    const memoEl = body.querySelector('#cr-memo');
    memoEl.addEventListener('input', () => {
      draft.memo = memoEl.value;
    });
  }

  /* ---------- Step 2: 路線・設備 ---------- */
  function renderStep2(body, val) {
    const n = draft.stations.length;
    const brOpts = [];
    for (let i = 1; i <= n - 2; i++) {
      brOpts.push(`<option value="${i}" ${draft.branchFrom === i ? 'selected' : ''}>${draft.stations[i].name}駅分岐</option>`);
    }

    const equipCycle = draft.bidirectional
      ? ['none', 'pass', 'freight', 'shared']
      : ['none', 'pass', 'freight'];

    let routeHtml = '<div class="cr-route-map">';
    for (let i = 0; i < n; i++) {
      const st = draft.stations[i];
      const isEnd = i === 0 || i === n - 1;
      const isBr = draft.hasBranch && i === draft.branchFrom;
      routeHtml += `
        <button type="button" class="cr-node equip-${st.equip} ${isEnd ? 'is-end' : ''}" data-st="${i}" ${isEnd ? 'disabled' : ''}>
          <span class="cr-node-name">${escapeHtml(st.name)}${isBr ? '⑂' : ''}</span>
          <span class="cr-node-eq">${isEnd ? '端' : equipLabel(st.equip)}</span>
        </button>
      `;
      if (i < n - 1) {
        const isSingle = draft.bidirectional && st.singleNext;
        routeHtml += `
          <button type="button" class="cr-seg-link ${isSingle ? 'single' : 'double'}" data-seg="${i}" ${!draft.bidirectional ? 'disabled' : ''}>
            <span>${isSingle ? '単' : '複'}</span>
          </button>
        `;
      }
    }
    routeHtml += '</div>';

    body.innerHTML = `
      <div class="cr-card">
        <div class="cr-card-title">本線駅数 ＆ 支線設定</div>
        <div class="cr-inline-between">
          <span>本線駅数（5〜11駅）</span>
          <div class="cr-pm-group">
            <button type="button" id="cr-st-minus" class="siding-pm" ${n <= 5 ? 'disabled' : ''}>−</button>
            <strong class="mono">${n}駅 (${draft.stations[0].name}〜${draft.stations[n - 1].name})</strong>
            <button type="button" id="cr-st-plus" class="siding-pm" ${n >= 11 ? 'disabled' : ''}>＋</button>
          </div>
        </div>
        <div class="cr-inline-between" style="margin-top:8px;">
          <span>支線（3駅 X-Y-Z）</span>
          <div class="cr-seg-row cols-2" style="width:170px;">
            <button type="button" class="cr-seg-btn ${!draft.hasBranch ? 'active' : ''}" data-branch="0">なし</button>
            <button type="button" class="cr-seg-btn ${draft.hasBranch ? 'active' : ''}" data-branch="1">あり</button>
          </div>
        </div>
        ${draft.hasBranch ? `
          <div class="cr-inline-between" style="margin-top:7px;">
            <span>分岐駅</span>
            <select id="cr-branch-from" class="cr-select" style="width:130px;">${brOpts.join('')}</select>
          </div>
        ` : ''}
      </div>

      <div class="cr-card">
        <div class="cr-card-title">タップで設備・線区を切替</div>
        <div class="cr-help-note">
          駅タップ：通(通常) → 待(旅客待避) → 貨(貨物専用中線)${draft.bidirectional ? ' → 中(上下共用中線)' : ''}<br>
          ${draft.bidirectional ? '駅間タップ：複(複線) ⇄ 単(単線区間)' : '※ 単複切替はStep 1で「上下線」をONにすると使えます'}
        </div>
        ${routeHtml}
        <div class="cr-legend-chips">
          ${draft.stations.map((s, idx) => (idx === 0 || idx === n - 1 || s.equip === 'none') ? '' : `<span class="cr-eq-pill equip-${s.equip}">${s.name}:${equipTitle(s.equip)}</span>`).join('')}
        </div>
      </div>

      ${draft.bidirectional ? `
        <div class="cr-card">
          <div class="cr-card-title">平面交差（クロスポイント）設定</div>
          <label class="cr-check-row">
            <input type="checkbox" id="cr-cross-term" ${(draft.crossFlags & 1) ? 'checked' : ''} />
            <span>終着駅(${draft.stations[n - 1].name})渡り線の平面交差判定（1:30以上）</span>
          </label>
          ${draft.hasBranch ? `
            <label class="cr-check-row">
              <input type="checkbox" id="cr-cross-branch" ${(draft.crossFlags & 2) ? 'checked' : ''} />
              <span>支線分岐駅(${draft.stations[draft.branchFrom].name})の平面交差判定（1:30以上）</span>
            </label>
          ` : ''}
        </div>
      ` : ''}

      ${renderValidationBox(val)}
    `;

    body.querySelector('#cr-st-minus').addEventListener('click', () => {
      if (n <= 5) return;
      rebuildStationLetters(n - 1);
      markModified();
      Sound.playClick(540);
      render();
    });
    body.querySelector('#cr-st-plus').addEventListener('click', () => {
      if (n >= 11) return;
      rebuildStationLetters(n + 1);
      markModified();
      Sound.playClick(600);
      render();
    });

    body.querySelectorAll('[data-branch]').forEach(btn => {
      btn.addEventListener('click', () => {
        const flag = btn.dataset.branch === '1';
        if (draft.hasBranch === flag) return;
        draft.hasBranch = flag;
        if (!flag) {
          draft.crossFlags &= ~2;
          for (const tr of draft.trains) {
            if (tr.routeMode === 2) tr.routeMode = 0;
          }
        }
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    const brSel = body.querySelector('#cr-branch-from');
    if (brSel) {
      brSel.addEventListener('change', () => {
        draft.branchFrom = Number(brSel.value);
        markModified();
        Sound.playClick(580);
        render();
      });
    }

    body.querySelectorAll('[data-st]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.st);
        const cur = draft.stations[idx].equip;
        const nextIdx = (equipCycle.indexOf(cur) + 1) % equipCycle.length;
        draft.stations[idx].equip = equipCycle[nextIdx];
        if (!draft.stations.some(s => s.equip === 'pass' || s.equip === 'shared')) {
          draft.goals.minTransfers = 0;
        }
        markModified();
        Sound.playClick(600);
        render();
      });
    });

    body.querySelectorAll('[data-seg]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!draft.bidirectional) return;
        const idx = Number(btn.dataset.seg);
        draft.stations[idx].singleNext = !draft.stations[idx].singleNext;
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    const ct = body.querySelector('#cr-cross-term');
    if (ct) {
      ct.addEventListener('change', () => {
        draft.crossFlags = ct.checked ? (draft.crossFlags | 1) : (draft.crossFlags & ~1);
        markModified();
        render();
      });
    }
    const cb = body.querySelector('#cr-cross-branch');
    if (cb) {
      cb.addEventListener('change', () => {
        draft.crossFlags = cb.checked ? (draft.crossFlags | 2) : (draft.crossFlags & ~2);
        markModified();
        render();
      });
    }
  }

  /* ---------- Step 3: 列車・条件 ---------- */
  function renderStep3(body, val) {
    const n = draft.stations.length;
    const cyc = Number(draft.cycle) || 60;
    const hasPassengerSiding = draft.stations.some(s => s.equip === 'pass' || s.equip === 'shared');
    const usedTypes = Array.from(new Set(draft.trains.map(t => t.type)));
    const durTargetType = usedTypes.includes('freight') ? 'freight' : (usedTypes.includes('local') ? 'local' : (usedTypes[0] || 'local'));
    const durTargetLabel = (TRAIN_TYPE_META[durTargetType] && TRAIN_TYPE_META[durTargetType].label) || '列車';

    const endStationOpts = (sel, dir) => {
      const suffix = dir === 'up' ? '発' : '止';
      let out = '';
      for (let i = 2; i <= n - 2; i++) {
        out += `<option value="${i}" ${Number(sel) === i ? 'selected' : ''}>${escapeHtml(draft.stations[i].name)}${suffix}</option>`;
      }
      return out;
    };

    const trainRowsHtml = draft.trains.map((tr, idx) => {
      const meta = TRAIN_TYPE_META[tr.type] || TRAIN_TYPE_META.local;
      const isUp = draft.bidirectional && tr.dir === 'up';
      return `
        <div class="cr-train-card" style="border-left: 4px solid ${meta.color};">
          <div class="cr-train-top">
            <span class="cr-tr-id mono">${escapeHtml(tr.id)}</span>
            <select class="cr-mini-sel" data-tr-type="${idx}">
              ${Object.entries(TRAIN_TYPE_META).map(([k, m]) => `<option value="${k}" ${tr.type === k ? 'selected' : ''}>${m.label}</option>`).join('')}
            </select>
            ${draft.bidirectional ? `
              <button type="button" class="cr-dir-pill ${tr.dir === 'up' ? 'up' : 'down'}" data-tr-dir="${idx}">
                ${tr.dir === 'up' ? '◀ 上り' : '下り ▶'}
              </button>
            ` : ''}
            <button type="button" class="cr-lock-pill ${tr.locked ? 'locked' : ''}" data-tr-lock="${idx}">
              ${tr.locked ? '🔒固定' : '自由'}
            </button>
            <button type="button" class="cr-del-btn" data-tr-del="${idx}" ${draft.trains.length <= 1 ? 'disabled' : ''}>✕</button>
          </div>
          <div class="cr-train-sub">
            <select class="cr-mini-sel" data-tr-rmode="${idx}">
              <option value="0" ${tr.routeMode === 0 ? 'selected' : ''}>本線通し</option>
              <option value="1" ${tr.routeMode === 1 ? 'selected' : ''}>${isUp ? '途中駅始発' : '途中駅止まり'}</option>
              ${draft.hasBranch ? `<option value="2" ${tr.routeMode === 2 ? 'selected' : ''}>支線直通</option>` : ''}
            </select>
            ${tr.routeMode === 1 ? `<select class="cr-mini-sel" data-tr-end="${idx}">${endStationOpts(tr.endStation, isUp ? 'up' : 'down')}</select>` : ''}
            ${tr.locked ? `
              <div class="cr-dep-adj">
                <button type="button" class="cr-tiny-pm" data-tr-dep="${idx}" data-delta="-2">−1m</button>
                <span class="mono">${formatMMSS(tr.depA)}</span>
                <button type="button" class="cr-tiny-pm" data-tr-dep="${idx}" data-delta="2">＋1m</button>
              </div>
            ` : '<span class="cr-auto-hint">※ 開始時自動配置</span>'}
          </div>
        </div>
      `;
    }).join('');

    const g = draft.goals;
    const maxSliderVal = cyc;

    body.innerHTML = `
      <div class="cr-card">
        <div class="cr-inline-between" style="margin-bottom:6px;">
          <div class="cr-card-title" style="margin:0;">列車編成（${draft.trains.length}/10本）</div>
          <button type="button" id="cr-add-train" class="cr-mini-btn primary" ${draft.trains.length >= 10 ? 'disabled' : ''}>＋ 列車を追加</button>
        </div>
        <div class="cr-train-list">${trainRowsHtml}</div>
      </div>

      <div class="cr-card">
        <div class="cr-card-title">クリア目標・制約条件</div>

        <div class="cr-slider-row">
          <div class="cr-sl-head"><span>各停 最大待ち上限</span><strong class="mono">${g.maxLocalWait > 0 ? formatShortMS(g.maxLocalWait) : '制約なし'}</strong></div>
          <input type="range" id="cr-goal-local" min="0" max="${maxSliderVal}" step="1" value="${Math.min(maxSliderVal, g.maxLocalWait)}" />
        </div>

        <div class="cr-slider-row">
          <div class="cr-sl-head"><span>優等 最大待ち上限</span><strong class="mono">${g.maxExpressWait > 0 ? formatShortMS(g.maxExpressWait) : '制約なし'}</strong></div>
          <input type="range" id="cr-goal-exp" min="0" max="${maxSliderVal}" step="1" value="${Math.min(maxSliderVal, g.maxExpressWait)}" />
        </div>

        <div class="cr-slider-row">
          <div class="cr-sl-head"><span>所要時間上限（${durTargetLabel}）</span><strong class="mono">${g.maxDuration > 0 ? formatShortMS(g.maxDuration) : '制約なし'}</strong></div>
          <input type="range" id="cr-goal-dur" min="0" max="127" step="1" value="${Math.min(127, g.maxDuration)}" />
        </div>

        ${draft.bidirectional ? `
          <div class="cr-slider-row">
            <div class="cr-sl-head"><span>使用編成数 上限</span><strong class="mono">${g.maxFleet > 0 ? `${g.maxFleet}編成` : '制約なし'}</strong></div>
            <input type="range" id="cr-goal-fleet" min="0" max="15" step="1" value="${Math.min(15, g.maxFleet)}" />
          </div>
        ` : ''}

        ${hasPassengerSiding ? `
          <div class="cr-slider-row">
            <div class="cr-sl-head"><span>緩急接続 必要回数</span><strong class="mono">${g.minTransfers > 0 ? `${g.minTransfers}回以上` : '制約なし'}</strong></div>
            <input type="range" id="cr-goal-trans" min="0" max="5" step="1" value="${Math.min(5, g.minTransfers)}" />
          </div>
        ` : ''}
      </div>

      ${renderValidationBox(val)}
    `;

    body.querySelector('#cr-add-train').addEventListener('click', () => {
      if (draft.trains.length >= 10) return;
      const lastDir = draft.trains[draft.trains.length - 1]?.dir === 'down' && draft.bidirectional ? 'up' : 'down';
      const newId = generateTrainId('local', lastDir);
      draft.trains.push({
        id: newId,
        type: 'local',
        dir: lastDir,
        depA: 0,
        locked: false,
        routeMode: 0,
        endStation: Math.max(2, n - 2),
        dwells: {}
      });
      markModified();
      Sound.playClick(600);
      render();
    });

    body.querySelectorAll('[data-tr-type]').forEach(sel => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.trType);
        const tr = draft.trains[idx];
        tr.type = sel.value;
        tr.id = generateTrainId(tr.type, tr.dir);
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    body.querySelectorAll('[data-tr-dir]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.trDir);
        const tr = draft.trains[idx];
        tr.dir = tr.dir === 'up' ? 'down' : 'up';
        tr.id = generateTrainId(tr.type, tr.dir);
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    body.querySelectorAll('[data-tr-lock]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.trLock);
        draft.trains[idx].locked = !draft.trains[idx].locked;
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    body.querySelectorAll('[data-tr-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (draft.trains.length <= 1) return;
        const idx = Number(btn.dataset.trDel);
        draft.trains.splice(idx, 1);
        markModified();
        Sound.playClick(500);
        render();
      });
    });

    body.querySelectorAll('[data-tr-rmode]').forEach(sel => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.trRmode);
        draft.trains[idx].routeMode = Number(sel.value);
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    body.querySelectorAll('[data-tr-end]').forEach(sel => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.trEnd);
        draft.trains[idx].endStation = Number(sel.value);
        markModified();
        Sound.playClick(580);
        render();
      });
    });

    body.querySelectorAll('[data-tr-dep]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.trDep);
        const delta = Number(btn.dataset.delta);
        draft.trains[idx].depA = modCycle(draft.trains[idx].depA + delta, cyc);
        markModified();
        Sound.playClick(560);
        render();
      });
    });

    const bindGoalSlider = (id, key) => {
      const el = body.querySelector(id);
      if (!el) return;
      el.addEventListener('input', () => {
        draft.goals[key] = Number(el.value);
        markModified();
        const headVal = el.previousElementSibling.querySelector('strong');
        if (headVal) {
          if (key === 'maxFleet') headVal.textContent = draft.goals[key] > 0 ? `${draft.goals[key]}編成` : '制約なし';
          else if (key === 'minTransfers') headVal.textContent = draft.goals[key] > 0 ? `${draft.goals[key]}回以上` : '制約なし';
          else headVal.textContent = draft.goals[key] > 0 ? formatShortMS(draft.goals[key]) : '制約なし';
        }
      });
      el.addEventListener('change', () => render());
    };
    bindGoalSlider('#cr-goal-local', 'maxLocalWait');
    bindGoalSlider('#cr-goal-exp', 'maxExpressWait');
    bindGoalSlider('#cr-goal-dur', 'maxDuration');
    bindGoalSlider('#cr-goal-fleet', 'maxFleet');
    bindGoalSlider('#cr-goal-trans', 'minTransfers');
  }

  function renderValidationBox(val) {
    if (val.ok) {
      return `
        <div id="creator-val-box" class="cr-val-box ok">
          ✓ 静的バリデーション通過：Step 4 のテストプレイへ進めます
        </div>
      `;
    }
    return `
      <div id="creator-val-box" class="cr-val-box ng">
        <div class="cr-val-head">⚠️ 破綻チェック警告（テストプレイ開始不可）</div>
        <ul>${val.errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
      </div>
    `;
  }

  global.SujiyaCreator = {
    init,
    getDraft,
    setDraft,
    render,
    syncFromLiveTrains,
    setVerifiedResult,
    upsertDraftSlot,
    deleteDraftSlot
  };
})(window);
