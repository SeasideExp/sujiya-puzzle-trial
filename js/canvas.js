(function (global) {
  'use strict';

  /* =========================================================================
   * Canvas共通ヘルパー ＆ ミニ路線図・ダイヤグラム描画＆ヒットテスト
   * ========================================================================= */
  const { MIN_HEADWAY, EPS } = global.SujiyaData;
  const {
    getCycle,
    getTrainDir,
    formatMMSS,
    getBranchStartIdx,
    getMainEndIdx,
    isBranchStationIdx,
    isFreightOnlySiding,
    isSharedSidingStation,
    usesSidingAt,
    isBranchTrain,
    computeSchedule,
    getDynamicCycleShifts
  } = global.SujiyaEngine;

  const dLayout = { w: 380, h: 320, left: 70, right: 10, top: 20, bottom: 12 };

  function setupCanvas(canvas, fallbackW = 360, fallbackH = 260) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(120, Math.floor(rect.width || canvas.clientWidth || fallbackW));
    const h = Math.max(40, Math.floor(rect.height || canvas.clientHeight || fallbackH));
    const dpr = Math.min(global.devicePixelRatio || 1, 2.5);
    const targetW = Math.floor(w * dpr);
    const targetH = Math.floor(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function fillRoundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
    ctx.fill();
  }

  function strokeRoundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
    ctx.stroke();
  }

  function isSingleSeg(stage, i) {
    return !!(stage.trackTypes && stage.trackTypes[i] === 'single');
  }

  function isDoubleSeg(stage, i) {
    if (stage.trackTypes) return stage.trackTypes[i] === 'double';
    return !!stage.bidirectional;
  }

  function hasOpposingOps(stage) {
    return !!(stage.bidirectional || stage.singleTrack || (stage.initialTrains && stage.initialTrains.some(t => getTrainDir(t) === 'up')));
  }

  /* ==================== ミニ路線図 Canvas 描画 ==================== */
  function getRouteNodeCoords(stage, w, h) {
    const padX = 16;
    const coords = {};
    if (!stage.hasBranch) {
      const n = stage.stations.length;
      const yMain = h * 0.60;
      const ySiding = h * 0.22;
      for (let i = 0; i < n; i++) {
        coords[i] = { x: padX + (i / (n - 1)) * (w - padX * 2), y: yMain };
      }
      return { coords, yMain, ySiding, segW: (w - padX * 2) / (n - 1) };
    } else {
      const mainEnd = getMainEndIdx(stage);
      const brStart = getBranchStartIdx(stage);
      const brFrom = stage.branchFrom ?? 3;
      const yMain = h * 0.44;
      const ySiding = h * 0.16;
      const yBranch = h * 0.80;
      const stepX = (w - padX * 2) / mainEnd;
      for (let i = 0; i <= mainEnd; i++) {
        coords[i] = { x: padX + i * stepX, y: yMain };
      }
      const brCount = stage.stations.length - brStart;
      const brStartX = coords[brFrom].x;
      const naturalEndX = brStartX + brCount * stepX;
      const brStepX = naturalEndX <= (w - padX)
        ? stepX
        : Math.max(12, ((w - padX) - brStartX) / Math.max(1, brCount));
      for (let k = 0; k < brCount; k++) {
        coords[brStart + k] = { x: brStartX + (k + 1) * brStepX, y: yBranch };
      }
      return { coords, yMain, ySiding, yBranch, segW: stepX };
    }
  }

  function getTrainRoutePositions(train, stage, simTime, evaluation, layout) {
    const sch = evaluation.schedules[train.id];
    if (!sch) return [];
    const cyc = getCycle(stage);
    const { coords, yMain, ySiding } = layout;
    const route = train.route;
    const results = [];

    const maxShift = Math.max(2, Math.ceil((sch.arr[sch.endS] + cyc) / cyc));
    for (let shift = -1; shift <= maxShift; shift++) {
      const cand = simTime + shift * cyc;
      if (cand < sch.dep[sch.startS] || cand > sch.arr[sch.endS]) continue;

      for (let i = 0; i < route.length; i++) {
        const s = route[i];
        if (cand >= sch.arr[s] && cand <= sch.dep[s]) {
          const onSiding = usesSidingAt(train, stage, s);
          results.push({ x: coords[s].x, y: onSiding ? ySiding : coords[s].y, onSiding });
          break;
        }
        if (i < route.length - 1) {
          const nxt = route[i + 1];
          if (cand > sch.dep[s] && cand < sch.arr[nxt]) {
            const prog = (cand - sch.dep[s]) / (sch.arr[nxt] - sch.dep[s]);
            const p0 = coords[s], p1 = coords[nxt];
            const x = p0.x + (p1.x - p0.x) * prog;
            let y = p0.y + (p1.y - p0.y) * prog;

            const entering = usesSidingAt(train, stage, nxt);
            const leaving = usesSidingAt(train, stage, s);
            let enterEase = 0;
            let leaveEase = 0;
            if (entering && prog > 0.35) {
              const p = Math.min(1, (prog - 0.35) / 0.45);
              enterEase = p * p * (3 - 2 * p);
            }
            if (leaving && prog < 0.65) {
              const p = Math.max(0, 1 - prog / 0.45);
              leaveEase = p * p * (3 - 2 * p);
            }
            const sidingEase = Math.max(enterEase, leaveEase);
            if (sidingEase > 0) {
              y = y + (ySiding - yMain) * sidingEase;
            }
            results.push({ x, y, onSiding: false });
            break;
          }
        }
      }
    }
    return results;
  }

  function renderRouteMap(routemapCanvas, { stage, trains, evaluation, state, isTypeVisible, isDirDimmed = () => false, onOvertake }) {
    if (!routemapCanvas) return;
    routemapCanvas.classList.toggle('branch-tall', !!stage.hasBranch);
    const { ctx, w, h } = setupCanvas(routemapCanvas, 380, stage.hasBranch ? 56 : 42);
    const isDark = !!(state && state.darkMode);
    ctx.clearRect(0, 0, w, h);

    const layout = getRouteNodeCoords(stage, w, h);
    const { coords, yMain, ySiding, segW } = layout;

    // 1) 待避線（貨物専用中線・共用中線・旅客待避線）
    ctx.lineCap = 'round';
    for (const s of stage.sidingStations) {
      const isFreightOnly = isFreightOnlySiding(stage, s);
      const isShared = isSharedSidingStation(stage, s);
      const cx = coords[s].x;
      const offOut = Math.min(segW * 0.58, 28);
      const offIn = Math.min(segW * 0.24, 11);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - offOut, yMain);
      ctx.bezierCurveTo(cx - offOut * 0.65, yMain, cx - offIn * 1.5, ySiding, cx - offIn, ySiding);
      ctx.lineTo(cx + offIn, ySiding);
      ctx.bezierCurveTo(cx + offIn * 1.5, ySiding, cx + offOut * 0.65, yMain, cx + offOut, yMain);
      if (isFreightOnly) {
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = '#78716c';
        ctx.lineWidth = 1.8;
      } else if (isShared) {
        ctx.setLineDash([4, 2]);
        ctx.strokeStyle = '#7c3aed';
        ctx.lineWidth = 2.0;
      } else {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.1;
      }
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = isFreightOnly
        ? (isDark ? '#d6d3d1' : '#57534e')
        : (isShared ? (isDark ? '#c4b5fd' : '#6d28d9') : (isDark ? '#fbbf24' : '#b45309'));
      ctx.font = '800 7.2px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const sidingLabel = isFreightOnly
        ? `${stage.stations[s]}[貨]`
        : (isShared ? `${stage.stations[s]}[中]` : `${stage.stations[s]}待避`);
      ctx.fillText(sidingLabel, cx, Math.max(5, ySiding - 6.5));
    }

    // 2) 支線（Y字分岐）
    if (stage.hasBranch) {
      const brFrom = stage.branchFrom ?? 3;
      const brStart = getBranchStartIdx(stage);
      const d = coords[brFrom];
      const x = coords[brStart];
      const z = coords[stage.stations.length - 1];
      const drawBranchPath = (offsetY) => {
        ctx.beginPath();
        ctx.moveTo(d.x, d.y + offsetY);
        ctx.bezierCurveTo(d.x + segW * 0.45, d.y + offsetY, x.x - segW * 0.45, x.y + offsetY, x.x, x.y + offsetY);
        ctx.lineTo(z.x, z.y + offsetY);
        ctx.stroke();
      };
      ctx.strokeStyle = '#0d9488';
      if (stage.bidirectional) {
        ctx.lineWidth = 1.5;
        drawBranchPath(-1.8);
        drawBranchPath(1.8);
      } else {
        ctx.lineWidth = 2.6;
        drawBranchPath(0);
      }
    }

    // 3) 本線（区間別に複線=2本線、単線=1本線）
    const mainEnd = getMainEndIdx(stage);
    for (let i = 0; i < mainEnd; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      if (isDoubleSeg(stage, i)) {
        ctx.strokeStyle = isDark ? '#cbd5e1' : '#0f172a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y - 2);
        ctx.lineTo(p1.x, p1.y - 2);
        ctx.moveTo(p0.x, p0.y + 2);
        ctx.lineTo(p1.x, p1.y + 2);
        ctx.stroke();
      } else {
        ctx.strokeStyle = isSingleSeg(stage, i)
          ? (isDark ? '#f59e0b' : '#b45309')
          : (isDark ? '#cbd5e1' : '#0f172a');
        ctx.lineWidth = isSingleSeg(stage, i) ? 2.6 : 2.8;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // 4) 駅ノード＆駅名
    stage.stations.forEach((stName, s) => {
      const p = coords[s];
      const isSiding = stage.sidingStations.includes(s);
      const isFreightOnly = isFreightOnlySiding(stage, s);
      const isShared = isSharedSidingStation(stage, s);
      const isExchange = stage.stationTypes && stage.stationTypes[s] === 'exchange';
      const isHigh = stage.highlightStations.includes(s);
      const isBr = isBranchStationIdx(stage, s);

      ctx.beginPath();
      ctx.arc(p.x, p.y, isHigh ? 3.9 : 2.9, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#1e293b' : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = isFreightOnly
        ? (isDark ? '#a8a29e' : '#78716c')
        : (isShared ? (isDark ? '#a78bfa' : '#7c3aed') : (isSiding || isExchange ? '#f59e0b' : (isBr ? '#14b8a6' : (isHigh ? (isDark ? '#f8fafc' : '#0f172a') : '#64748b'))));
      ctx.lineWidth = isHigh ? 2 : 1.5;
      ctx.stroke();

      // 貨物専用中線はホームがないため側線上の白丸ノードを省略
      if (isSiding && !isFreightOnly) {
        ctx.beginPath();
        ctx.arc(p.x, ySiding, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? '#1e293b' : '#ffffff';
        ctx.fill();
        ctx.strokeStyle = isShared ? (isDark ? '#a78bfa' : '#7c3aed') : '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.fillStyle = isFreightOnly
        ? (isDark ? '#d6d3d1' : '#57534e')
        : (isShared ? (isDark ? '#c4b5fd' : '#6d28d9') : (isSiding || isExchange ? (isDark ? '#fbbf24' : '#b45309') : (isBr ? (isDark ? '#5eead4' : '#0f766e') : (isHigh ? (isDark ? '#f8fafc' : '#0f172a') : (isDark ? '#94a3b8' : '#64748b')))));
      ctx.font = `${isHigh ? '800 8.8px' : '700 8.2px'} -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lblY = isBr ? (p.y + 9) : (stage.hasBranch ? (p.y + 10.5) : (h - 5.5));
      const dispName = isExchange ? `${stName}[交]` : stName;
      ctx.fillText(dispName, p.x, lblY);
    });

    // 5) 走行中の列車アイコン
    const mainlinePassers = [];
    const sidingHolders = [];
    const opposingMode = hasOpposingOps(stage);

    for (const tr of trains) {
      const positions = getTrainRoutePositions(tr, stage, state.simTime, evaluation, layout);
      const dimmed = isDirDimmed(tr);
      const visible = isTypeVisible(tr.type) && !dimmed;
      const dir = getTrainDir(tr);

      for (const pos of positions) {
        if (pos.onSiding) {
          sidingHolders.push(pos.x);
        } else if (tr.type === 'semi' || tr.type === 'express' || tr.type === 'rapid') {
          mainlinePassers.push({ x: pos.x, isExpress: tr.type === 'express' || tr.type === 'rapid' });
        }

        const laneOffset = opposingMode && !pos.onSiding ? (dir === 'up' ? -3 : 3) : 0;
        const drawY = pos.y + laneOffset;

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.15 : (visible ? 1 : 0.25);
        const bw = opposingMode ? 22 : 18;
        const bh = 11;
        ctx.fillStyle = tr.color;
        fillRoundRect(ctx, pos.x - bw / 2, drawY - bh / 2, bw, bh, 3.5);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        strokeRoundRect(ctx, pos.x - bw / 2, drawY - bh / 2, bw, bh, 3.5);

        ctx.fillStyle = '#ffffff';
        ctx.font = '800 6.8px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const iconText = opposingMode
          ? (dir === 'up' ? `◀${tr.short}` : `${tr.short}▶`)
          : tr.short;
        ctx.fillText(iconText, pos.x, drawY + 0.5);
        ctx.restore();
      }
    }

    if (state.isPlaying && state.overtakeSoundCooldown <= 0) {
      for (const p of mainlinePassers) {
        if (sidingHolders.some(sx => Math.abs(p.x - sx) < 5.5)) {
          if (onOvertake) onOvertake(p.isExpress);
          break;
        }
      }
    }
  }

  /* ==================== ダイヤグラム Canvas 描画（可変サイクル完全実線クリッピング対応） ==================== */
  function getViewTimeBounds(state, stage) {
    const cyc = getCycle(stage);
    const pad = cyc >= 120 ? 6 : 4;
    if (!state.zoomed) {
      return { tMin: -pad, tMax: cyc + pad, span: cyc + pad * 2 };
    }
    const span = cyc >= 120 ? 60 : 34; // 60分ステージ拡大時は30分幅（60マス）
    const minOff = -pad;
    const maxOff = (cyc + pad) - span;
    state.viewOffset = Math.max(minOff, Math.min(maxOff, state.viewOffset));
    return { tMin: state.viewOffset, tMax: state.viewOffset + span, span };
  }

  function timeToX(t, state, stage) {
    const { tMin, span } = getViewTimeBounds(state, stage);
    return dLayout.left + ((t - tMin) / span) * (dLayout.w - dLayout.left - dLayout.right);
  }

  function xToTimeDelta(dx, state, stage) {
    const { span } = getViewTimeBounds(state, stage);
    return (dx / Math.max(1, dLayout.w - dLayout.left - dLayout.right)) * span;
  }

  function formatStationRowLabel(stage, idx, name) {
    const stType = stage.stationTypes && stage.stationTypes[idx];
    if (stType === 'sharedSiding') return `${name}[中]`;
    const isFreightOnly = isFreightOnlySiding(stage, idx);
    if (isFreightOnly) return `${name}貨`;
    if (stType === 'exchange') return `${name}[交]`;
    const isSiding = stage.sidingStations.includes(idx);
    return isSiding ? `${name}★` : name;
  }

  function getDiagramRows(stage) {
    const plotTop = dLayout.top;
    const plotH = Math.max(80, dLayout.h - dLayout.top - dLayout.bottom);

    if (!stage.hasBranch) {
      const n = stage.stations.length;
      const rows = stage.stations.map((name, idx) => ({
        stationIdx: idx,
        label: formatStationRowLabel(stage, idx, name),
        isBranchRow: false,
        isDuplicateD: false,
        y: plotTop + (idx / (n - 1)) * plotH
      }));
      return { rows, dividerY: null };
    } else {
      const brStart = getBranchStartIdx(stage);
      const mainCount = stage.mainStationCount || brStart;
      const brCount = stage.stations.length - brStart;
      const brFrom = stage.branchFrom ?? 3;
      const totalUnits = mainCount + brCount + 0.8;
      const unitH = plotH / totalUnits;
      const rows = [];

      for (let i = 0; i < mainCount; i++) {
        rows.push({
          stationIdx: i,
          label: formatStationRowLabel(stage, i, stage.stations[i]),
          isBranchRow: false,
          isDuplicateD: false,
          y: plotTop + i * unitH
        });
      }
      const dividerY = plotTop + (mainCount - 0.1) * unitH;
      rows.push({
        stationIdx: brFrom,
        label: `(${stage.stations[brFrom]})`,
        isBranchRow: true,
        isDuplicateD: true,
        y: plotTop + (mainCount + 0.8) * unitH
      });
      for (let k = 0; k < brCount; k++) {
        const sIdx = brStart + k;
        rows.push({
          stationIdx: sIdx,
          label: stage.stations[sIdx],
          isBranchRow: true,
          isDuplicateD: false,
          y: plotTop + (mainCount + 1.8 + k) * unitH
        });
      }
      return { rows, dividerY };
    }
  }

  function getStationY(rows, stationIdx, isBranchSide = false) {
    if (isBranchSide) {
      const found = rows.find(r => r.stationIdx === stationIdx && r.isBranchRow);
      if (found) return found.y;
    }
    const found = rows.find(r => r.stationIdx === stationIdx && !r.isBranchRow)
      || rows.find(r => r.stationIdx === stationIdx);
    return found ? found.y : dLayout.top;
  }

  function getTrainDrawParts(sch, stage, rows, state) {
    const route = sch.train.route;
    const br = isBranchTrain(sch.train, stage);
    const brFrom = stage.branchFrom ?? 3;

    if (!br) {
      const pts = [];
      for (const s of route) {
        const y = getStationY(rows, s, false);
        pts.push([timeToX(sch.arr[s], state, stage), y]);
        if (Math.abs(sch.dep[s] - sch.arr[s]) > EPS) {
          pts.push([timeToX(sch.dep[s], state, stage), y]);
        }
      }
      return { polylines: [pts], branchJump: null };
    } else {
      const mainPts = [];
      const brPts = [];
      let jump = null;

      for (const s of route) {
        if (!isBranchStationIdx(stage, s)) {
          const y = getStationY(rows, s, false);
          mainPts.push([timeToX(sch.arr[s], state, stage), y]);
          if (Math.abs(sch.dep[s] - sch.arr[s]) > EPS) {
            mainPts.push([timeToX(sch.dep[s], state, stage), y]);
          }
          if (s === brFrom) {
            const isUpBr = getTrainDir(sch.train) === 'up';
            const xJumpD = timeToX(isUpBr ? sch.arr[brFrom] : sch.dep[brFrom], state, stage);
            const yDMain = getStationY(rows, brFrom, false);
            const yDBr = getStationY(rows, brFrom, true);
            jump = { x: xJumpD, y1: yDMain, y2: yDBr };
            brPts.push([xJumpD, yDBr]);
          }
        } else {
          const y = getStationY(rows, s, true);
          brPts.push([timeToX(sch.arr[s], state, stage), y]);
          if (Math.abs(sch.dep[s] - sch.arr[s]) > EPS) {
            brPts.push([timeToX(sch.dep[s], state, stage), y]);
          }
        }
      }
      return { polylines: [mainPts, brPts], branchJump: jump };
    }
  }

  /**
   * 指定時刻 t（例：t=0）における列車スジのY座標を取得（折り返し左端ラベル配置用）
   */
  function getTrainYAtTime(sch, stage, rows, targetT) {
    const route = sch.train.route;
    if (targetT < sch.dep[sch.startS] - EPS || targetT > sch.arr[sch.endS] + EPS) return null;

    for (let i = 0; i < route.length; i++) {
      const s = route[i];
      const isBr = isBranchStationIdx(stage, s);
      if (targetT >= sch.arr[s] - EPS && targetT <= sch.dep[s] + EPS) {
        return getStationY(rows, s, isBr);
      }
      if (i < route.length - 1) {
        const nxt = route[i + 1];
        if (targetT > sch.dep[s] && targetT < sch.arr[nxt]) {
          const prog = (targetT - sch.dep[s]) / (sch.arr[nxt] - sch.dep[s]);
          const isBrEdge = isBranchStationIdx(stage, s) || isBranchStationIdx(stage, nxt);
          const y0 = getStationY(rows, s, isBrEdge);
          const y1 = getStationY(rows, nxt, isBrEdge);
          return y0 + (y1 - y0) * prog;
        }
      }
    }
    return null;
  }

  function drawSafetyBandForPolyline(ctx, pts, dxHeadway, alpha) {
    if (pts.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    pts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
    for (let i = pts.length - 1; i >= 0; i--) {
      ctx.lineTo(pts[i][0] + dxHeadway, pts[i][1]);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /**
   * 列車スジ群の描画（isGhostArea=falseなら00:00〜cycle内の完全実線、trueならガイド余白の薄い破線）
   */
  function drawTrainsLayer(ctx, stage, rows, ordered, selId, dxHeadway, isGhostArea, state, isTypeVisible, isDirDimmed, cycleShifts) {
    const cyc = getCycle(stage);
    const isActiveTrain = (tr) => isTypeVisible(tr.type) && !isDirDimmed(tr);

    // 1) 安全マージン帯（2:00＝4マス）は00:00〜cycle内のアクティブ列車の全シフトで描画
    if (!isGhostArea) {
      for (const tr of ordered) {
        if (!isActiveTrain(tr)) continue;
        const isSel = tr.id === selId;
        for (const shift of cycleShifts) {
          const sch = computeSchedule(tr, stage, shift * cyc);
          if (sch.arr[sch.endS] + MIN_HEADWAY < 0 || sch.dep[sch.startS] > cyc) continue;
          const parts = getTrainDrawParts(sch, stage, rows, state);
          for (const pts of parts.polylines) {
            drawSafetyBandForPolyline(ctx, pts, dxHeadway, isSel ? 0.17 : 0.075);
          }
        }
      }
    }

    // 2) スジ本体・支線接続点線・待避線太線・停車ドット
    for (const tr of ordered) {
      const dimmed = isDirDimmed(tr);
      const visible = isTypeVisible(tr.type) && !dimmed;
      const isSel = visible && tr.id === selId;

      for (const shift of cycleShifts) {
        const sch = computeSchedule(tr, stage, shift * cyc);
        if (!isGhostArea && (sch.arr[sch.endS] < -1 || sch.dep[sch.startS] > cyc + 1)) continue;
        const parts = getTrainDrawParts(sch, stage, rows, state);

        // 選択ハイライト光彩（メイン領域のみ）
        if (!isGhostArea && isSel) {
          ctx.save();
          ctx.globalAlpha = 0.24;
          ctx.strokeStyle = tr.color;
          ctx.lineWidth = 8.5;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (const pts of parts.polylines) {
            ctx.beginPath();
            pts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
            ctx.stroke();
          }
          ctx.restore();
        }

        // 支線分岐の縦接続破線 D → (D)
        if (parts.branchJump) {
          const j = parts.branchJump;
          ctx.save();
          ctx.globalAlpha = !visible ? 0.08 : (isGhostArea ? 0.22 : 0.72);
          ctx.strokeStyle = tr.color;
          ctx.lineWidth = isSel && !isGhostArea ? 2 : 1.4;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(j.x, j.y1);
          ctx.lineTo(j.x, j.y2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = tr.color;
          ctx.beginPath();
          ctx.arc(j.x, j.y1, 2.5, 0, Math.PI * 2);
          ctx.arc(j.x, j.y2, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // スジ本体線（別方向フィルタ中は0.15で薄表示、種別非表示時は0.10）
        ctx.save();
        if (dimmed) {
          ctx.globalAlpha = isGhostArea ? 0.07 : 0.15;
        } else if (!isTypeVisible(tr.type)) {
          ctx.globalAlpha = 0.10;
        } else {
          ctx.globalAlpha = isGhostArea ? 0.26 : 1.0;
        }
        ctx.strokeStyle = tr.color;
        if (tr.type === 'rapid' || tr.type === 'express') {
          ctx.lineWidth = isSel && !isGhostArea ? 3.8 : 2.9;
        } else if (tr.type === 'semi') {
          ctx.lineWidth = isSel && !isGhostArea ? 3.3 : 2.5;
        } else if (tr.type === 'freight') {
          ctx.lineWidth = isSel && !isGhostArea ? 3.2 : 2.4;
        } else {
          ctx.lineWidth = isSel && !isGhostArea ? 3.0 : 2.2;
        }
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (isGhostArea) ctx.setLineDash([4, 3]);
        for (const pts of parts.polylines) {
          ctx.beginPath();
          pts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
          ctx.stroke();
        }
        ctx.restore();

        if (isGhostArea || !visible) continue;

        // 待避線使用中の水平太線
        for (const s of stage.sidingStations) {
          if (usesSidingAt(tr, stage, s) && sch.arr[s] !== undefined) {
            const yS = getStationY(rows, s, false);
            ctx.save();
            ctx.strokeStyle = tr.color;
            ctx.lineWidth = isSel ? 5.6 : 4.2;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(timeToX(sch.arr[s], state, stage), yS);
            ctx.lineTo(timeToX(sch.dep[s], state, stage), yS);
            ctx.stroke();
            ctx.restore();
          }
        }

        // 優等列車の途中停車ドット＆F止まり終着マーカー
        if (tr.type !== 'local' && tr.type !== 'freight') {
          ctx.save();
          for (const s of tr.stops) {
            if (s === sch.startS || s === sch.endS) continue;
            if (sch.arr[s] === undefined) continue;
            const yS = getStationY(rows, s, isBranchStationIdx(stage, s));
            const xMid = timeToX((sch.arr[s] + sch.dep[s]) / 2, state, stage);
            ctx.beginPath();
            ctx.arc(xMid, yS, isSel ? 3.0 : 2.3, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = tr.color;
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
          ctx.restore();
        }

        if (tr.badge && tr.badge.endsWith('止')) {
          const ex = timeToX(sch.arr[sch.endS], state, stage);
          const ey = getStationY(rows, sch.endS, false);
          ctx.save();
          ctx.fillStyle = tr.color;
          fillRoundRect(ctx, ex - 3.5, ey - 3.5, 7, 7, 1.5);
          ctx.restore();
        }
      }
    }
  }

  function renderDiagram(diagramCanvas, { stage, trains, selectedTrain, evaluation, state, isTypeVisible, isDirDimmed = () => false }) {
    if (!diagramCanvas) return;
    const { ctx, w, h } = setupCanvas(diagramCanvas, 380, 320);
    dLayout.w = w;
    dLayout.h = h;

    const isDark = !!(state && state.darkMode);
    const cyc = getCycle(stage);
    const selId = selectedTrain ? selectedTrain.id : null;
    const { rows, dividerY } = getDiagramRows(stage);
    const { tMin, tMax } = getViewTimeBounds(state, stage);

    ctx.clearRect(0, 0, w, h);
    if (isDark) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
    }

    const plotLeft = dLayout.left;
    const plotRight = w - dLayout.right;
    const plotTop = dLayout.top;
    const plotBottom = h - dLayout.bottom;
    const x0 = timeToX(0, state, stage);
    const xCyc = timeToX(cyc, state, stage);
    const dxHeadway = timeToX(MIN_HEADWAY, state, stage) - timeToX(0, state, stage);

    const mainClipLeft = Math.max(plotLeft, x0);
    const mainClipRight = Math.min(plotRight, xCyc);
    const mainClipW = Math.max(0, mainClipRight - mainClipLeft);

    // 1) ループ外ガイド余白背景
    ctx.fillStyle = isDark ? '#1e293b' : '#f1f5f9';
    if (x0 > plotLeft) ctx.fillRect(plotLeft, plotTop, Math.min(plotRight, x0) - plotLeft, plotBottom - plotTop);
    if (xCyc < plotRight) ctx.fillRect(Math.max(plotLeft, xCyc), plotTop, plotRight - Math.max(plotLeft, xCyc), plotBottom - plotTop);

    // 1b) 単線区間の薄ベージュ帯（trackTypes[i] === 'single'）
    if (stage.trackTypes) {
      const mainEnd = getMainEndIdx(stage);
      ctx.fillStyle = isDark ? 'rgba(245, 158, 11, 0.14)' : 'rgba(254, 243, 199, 0.35)';
      for (let i = 0; i < mainEnd; i++) {
        if (stage.trackTypes[i] === 'single') {
          const yA = getStationY(rows, i, false);
          const yB = getStationY(rows, i + 1, false);
          const yTop = Math.min(yA, yB);
          const yH = Math.abs(yB - yA);
          ctx.fillRect(plotLeft, yTop, plotRight - plotLeft, yH);
        }
      }
    }

    // 2) 待避駅ハイライト帯（貨物専用・共用中線・旅客待避駅）
    const bandH = stage.stations.length >= 10 ? 13 : 16;
    for (const s of stage.sidingStations) {
      const y = getStationY(rows, s, false);
      if (isFreightOnlySiding(stage, s)) {
        ctx.fillStyle = isDark ? 'rgba(100, 116, 139, 0.28)' : 'rgba(226, 232, 240, 0.72)';
      } else if (isSharedSidingStation(stage, s)) {
        ctx.fillStyle = isDark ? 'rgba(139, 92, 246, 0.22)' : 'rgba(237, 233, 254, 0.78)';
      } else {
        ctx.fillStyle = isDark ? 'rgba(245, 158, 11, 0.18)' : 'rgba(254, 249, 195, 0.82)';
      }
      ctx.fillRect(plotLeft, y - bandH / 2, plotRight - plotLeft, bandH);
    }

    if (dividerY !== null) {
      ctx.fillStyle = isDark ? 'rgba(13, 148, 136, 0.14)' : 'rgba(240, 253, 250, 0.72)';
      ctx.fillRect(plotLeft, dividerY, plotRight - plotLeft, plotBottom - dividerY + 6);
    }

    // 3) 時間縦グリッド＆時刻ラベル（60分ステージ: 通常10分/補助2分、拡大5分/補助1分）
    const isLongCycle = cyc >= 120;
    const gridStep = isLongCycle ? (state.zoomed ? 2 : 4) : 2;
    const tStartGrid = Math.floor(tMin / gridStep) * gridStep;
    const tEndGrid = Math.ceil(tMax / gridStep) * gridStep;

    for (let t = tStartGrid; t <= tEndGrid; t += gridStep) {
      const x = timeToX(t, state, stage);
      if (x < plotLeft - 1 || x > plotRight + 1) continue;
      const isBound = (t === 0 || t === cyc);
      const isMajor = isLongCycle ? (t % 20 === 0 || (state.zoomed && t % 10 === 0)) : (t % 10 === 0);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x, plotTop);
      ctx.lineTo(x, plotBottom);
      ctx.strokeStyle = isDark
        ? (isBound ? '#94a3b8' : (isMajor ? '#334155' : '#1e293b'))
        : (isBound ? '#334155' : (isMajor ? '#cbd5e1' : '#f1f5f9'));
      ctx.lineWidth = isBound ? 1.6 : (isMajor ? 1 : 0.75);
      if (isBound) ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.restore();

      const showLabel = isLongCycle
        ? (t % 20 === 0 || (state.zoomed && t % 10 === 0))
        : (t % 10 === 0 || (state.zoomed && t % 4 === 0));

      if (showLabel && t >= 0 && t <= cyc) {
        ctx.fillStyle = isDark ? (isBound ? '#f8fafc' : '#94a3b8') : (isBound ? '#0f172a' : '#64748b');
        ctx.font = `${isBound ? '800' : '600'} 9px ui-monospace, SFMono-Regular, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(formatMMSS(t), x, plotTop - 4.5);
      }
    }

    // 4) 支線区切り太線
    if (dividerY !== null) {
      const brFromName = stage.stations[stage.branchFrom ?? 3];
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(4, dividerY);
      ctx.lineTo(plotRight, dividerY);
      ctx.strokeStyle = isDark ? '#14b8a6' : '#0f766e';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.fillStyle = isDark ? '#5eead4' : '#0f766e';
      ctx.font = '800 8px -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`▼ 支線エリア (${brFromName}分岐)`, 6, dividerY - 1.5);
      ctx.restore();
    }

    // 5) 駅横線・駅名・左側の最大待ちバッジ
    const compactRows = rows.length >= 10;
    for (const r of rows) {
      const s = r.stationIdx;
      const y = r.y;
      const isSiding = !r.isDuplicateD && stage.sidingStations.includes(s);
      const isFreightOnly = !r.isDuplicateD && isFreightOnlySiding(stage, s);
      const isShared = !r.isDuplicateD && isSharedSidingStation(stage, s);
      const isExchange = !r.isDuplicateD && stage.stationTypes && stage.stationTypes[s] === 'exchange';
      const isHigh = !r.isDuplicateD && stage.highlightStations.includes(s);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotRight, y);
      ctx.strokeStyle = isFreightOnly
        ? (isDark ? '#64748b' : '#94a3b8')
        : (isShared ? '#8b5cf6' : (isSiding || isExchange ? '#f59e0b' : (r.isBranchRow ? (isDark ? '#2dd4bf' : '#99f6e4') : (isHigh ? '#64748b' : (isDark ? '#1e293b' : '#e2e8f0')))));
      ctx.lineWidth = (isSiding || isExchange) ? 1.4 : (isHigh ? 1.1 : 0.85);
      if (isSiding) ctx.setLineDash([4, 2]);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = isFreightOnly
        ? (isDark ? '#cbd5e1' : '#475569')
        : (isShared ? (isDark ? '#c4b5fd' : '#6d28d9') : (isSiding || isExchange ? (isDark ? '#fbbf24' : '#b45309') : (r.isBranchRow ? (isDark ? '#5eead4' : '#0f766e') : (isHigh ? (isDark ? '#f8fafc' : '#0f172a') : (isDark ? '#94a3b8' : '#64748b')))));
      ctx.font = `${isHigh || r.isDuplicateD ? '800' : '700'} ${compactRows ? '9.8px' : '10.6px'} -apple-system, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.label, 5, y);

      if (!r.isDuplicateD && evaluation.stationBadgeInfo[s]) {
        const info = evaluation.stationBadgeInfo[s];
        const isOver = info.gap > info.clearLimit + EPS;
        const isPerf = !info.neutral && info.gap <= info.star3Limit + EPS;
        const bh = compactRows ? 13 : 15;

        ctx.fillStyle = info.neutral ? '#f1f5f9' : (isOver ? '#fee2e2' : (isPerf ? '#d1fae5' : '#e0f2fe'));
        fillRoundRect(ctx, 28, y - bh / 2, 38, bh, 4);
        ctx.strokeStyle = info.neutral ? '#cbd5e1' : (isOver ? '#fca5a5' : (isPerf ? '#6ee7b7' : '#7dd3fc'));
        ctx.lineWidth = 0.9;
        strokeRoundRect(ctx, 28, y - bh / 2, 38, bh, 4);

        ctx.fillStyle = info.neutral ? '#64748b' : (isOver ? '#b91c1c' : (isPerf ? '#065f46' : '#0369a1'));
        ctx.font = `800 ${compactRows ? '8.2px' : '8.8px'} ui-monospace, SFMono-Regular, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatMMSS(info.gap), 47, y + 0.5);
      }
    }

    // 5b) 平面交差駅バッジ（crossPoints）
    if (stage.crossPoints && stage.crossPoints.length > 0) {
      for (const cp of stage.crossPoints) {
        const y = getStationY(rows, cp.stationIdx, false);
        const violated = evaluation.crossViolationStations && evaluation.crossViolationStations.has(cp.stationIdx);
        const bw = 36;
        const bh = 13;
        const bx = plotRight - bw - 3;
        const by = Math.max(plotTop + 2, Math.min(plotBottom - bh - 2, y - bh / 2));

        ctx.save();
        ctx.fillStyle = violated
          ? (isDark ? 'rgba(159, 18, 57, 0.85)' : '#fee2e2')
          : (isDark ? 'rgba(30, 41, 59, 0.90)' : 'rgba(255, 255, 255, 0.88)');
        fillRoundRect(ctx, bx, by, bw, bh, 3.5);
        ctx.strokeStyle = violated ? (isDark ? '#fb7185' : '#dc2626') : (isDark ? '#475569' : '#cbd5e1');
        ctx.lineWidth = violated ? 1.2 : 0.9;
        strokeRoundRect(ctx, bx, by, bw, bh, 3.5);
        ctx.fillStyle = violated ? (isDark ? '#fecdd3' : '#b91c1c') : (isDark ? '#cbd5e1' : '#64748b');
        ctx.font = '800 7.4px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✕交差', bx + bw / 2, by + bh / 2 + 0.4);
        ctx.restore();
      }
    }

    const cycleShifts = getDynamicCycleShifts(stage, trains);
    const wrapShifts = cycleShifts.filter(sh => sh < 0);

    const ordered = [...trains].sort((a, b) => {
      const score = (tr) => {
        const active = isTypeVisible(tr.type) && !isDirDimmed(tr);
        if (!active) return 0;
        return tr.id === selId ? 2 : 1;
      };
      return score(a) - score(b);
    });

    // 6a) ガイド余白（00:00未満・cycle超過）だけ薄いゴースト破線を描画
    ctx.save();
    ctx.beginPath();
    if (x0 > plotLeft) {
      ctx.rect(plotLeft, plotTop - 8, Math.min(plotRight, x0) - plotLeft, (plotBottom - plotTop) + 16);
    }
    if (xCyc < plotRight) {
      ctx.rect(Math.max(plotLeft, xCyc), plotTop - 8, plotRight - Math.max(plotLeft, xCyc), (plotBottom - plotTop) + 16);
    }
    ctx.clip();
    drawTrainsLayer(ctx, stage, rows, ordered, selId, dxHeadway, true, state, isTypeVisible, isDirDimmed, cycleShifts);
    ctx.restore();

    // 6b) 00:00〜cycleのメイン領域：全サイクルシフトを100%完全実線＆安全帯で描画
    if (mainClipW > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(mainClipLeft, plotTop - 8, mainClipW, (plotBottom - plotTop) + 16);
      ctx.clip();
      drawTrainsLayer(ctx, stage, rows, ordered, selId, dxHeadway, false, state, isTypeVisible, isDirDimmed, cycleShifts);

      // 始発ラベル＆cycle超え折り返し実線の左端ラベル（上り列車は発駅側にも配置可能だが上部/下部が見やすいため発駅行付近 or 上端に統一）
      for (const tr of ordered) {
        if (!isTypeVisible(tr.type) || isDirDimmed(tr)) continue;
        const isSel = tr.id === selId;
        const shortBadge = tr.badge === '支線' ? '支' : tr.badge;
        const lbl = tr.locked ? `🔒${tr.short}` : (shortBadge ? `${tr.short}${shortBadge}` : tr.short);
        const tagW = Math.max(21, lbl.length * 6.2 + 6);

        // 始発タグ (shift = 0): 上り列車は発駅(route[0])のy行直上、下り列車はplotTop付近
        const sch0 = computeSchedule(tr, stage, 0);
        const lx = timeToX(sch0.dep[sch0.startS], state, stage);
        const clampedLx = Math.max(x0 + tagW / 2 + 1, Math.min(xCyc - tagW / 2 - 1, lx));
        const isUp = getTrainDir(tr) === 'up';
        const startY = isUp
          ? Math.max(plotTop + 16, getStationY(rows, sch0.startS, isBranchStationIdx(stage, sch0.startS)) - 14.5)
          : plotTop + 1.5;

        ctx.save();
        ctx.globalAlpha = isSel ? 1 : 0.90;
        ctx.fillStyle = tr.color;
        fillRoundRect(ctx, clampedLx - tagW / 2, startY, tagW, 13, 3.5);
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 7.6px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, clampedLx, startY + 6.8);
        ctx.restore();

        // 折り返し実線の左端ラベル (shift < 0 で t=0 をまたいでいるもの)
        for (const shift of wrapShifts) {
          const schW = computeSchedule(tr, stage, shift * cyc);
          if (schW.dep[schW.startS] < -EPS && schW.arr[schW.endS] > EPS) {
            const yAt0 = getTrainYAtTime(schW, stage, rows, 0.3);
            if (yAt0 !== null) {
              const wrapW = Math.max(19, tr.short.length * 6.4 + 6);
              const wx = x0 + 2.5;
              const wy = Math.max(plotTop + 16, Math.min(plotBottom - 8, yAt0));
              ctx.save();
              ctx.globalAlpha = isSel ? 1 : 0.92;
              ctx.fillStyle = tr.color;
              fillRoundRect(ctx, wx, wy - 6, wrapW, 12, 3.5);
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1;
              strokeRoundRect(ctx, wx, wy - 6, wrapW, 12, 3.5);
              ctx.fillStyle = '#ffffff';
              ctx.font = '800 7.3px -apple-system, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(tr.short, wx + wrapW / 2, wy + 0.3);
              ctx.restore();
            }
          }
        }
      }

      // 車両運用折り返しループ破線（fleetLinks: 終着駅上下端の折り返し弧）
      if (evaluation.fleetResult && evaluation.fleetResult.fleetLinks && evaluation.fleetResult.fleetLinks.length > 0) {
        for (const link of evaluation.fleetResult.fleetLinks) {
          if (!isTypeVisible(link.fromTrain.type) && !isTypeVisible(link.toTrain.type)) continue;
          const anyDimmed = isDirDimmed(link.fromTrain) || isDirDimmed(link.toTrain);
          const yTerm = getStationY(rows, link.terminal, isBranchStationIdx(stage, link.terminal));
          const isTop = link.terminal === 0;
          const curveDir = isTop ? 13 : -13;

          for (const shift of [-1, 0]) {
            const tStart = link.arrTime + shift * cyc;
            const tEnd = tStart + link.wait;
            if (tEnd < 0 || tStart > cyc) continue;
            const x1 = timeToX(tStart, state, stage);
            const x2 = timeToX(tEnd, state, stage);
            if (x2 - x1 < 4) continue;
            const xm = (x1 + x2) / 2;

            ctx.save();
            ctx.globalAlpha = anyDimmed ? 0.25 : 0.85;
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 1.4;
            ctx.setLineDash([3, 2]);
            ctx.beginPath();
            ctx.moveTo(x1, yTerm);
            ctx.quadraticCurveTo(xm, yTerm + curveDir, x2, yTerm);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#0284c7';
            ctx.beginPath();
            ctx.arc(x1, yTerm, 2.0, 0, Math.PI * 2);
            ctx.arc(x2, yTerm, 2.0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }

      // 緩急接続「乗」マーク描画（同一駅・同時刻は重複統合、快急乗継は金色、方向・種別フィルタ連動）
      if (evaluation.transfers && evaluation.transfers.length > 0) {
        const badgeMap = new Map();
        for (const tr of evaluation.transfers) {
          const dimmed = isDirDimmed(tr.sup) || (!isTypeVisible(tr.sup.type) && !isTypeVisible(tr.sub.type));
          const key = `${tr.stationIdx}_${Math.round(tr.depTime * 2)}`;
          const prev = badgeMap.get(key);
          if (!prev || (prev.dimmed && !dimmed) || (prev.dimmed === dimmed && tr.isRapid)) {
            badgeMap.set(key, { stationIdx: tr.stationIdx, depTime: tr.depTime, isRapid: tr.isRapid, dimmed });
          }
        }
        for (const b of badgeMap.values()) {
          const bx = timeToX(b.depTime, state, stage);
          const by = getStationY(rows, b.stationIdx, false) - 8.5;
          ctx.save();
          ctx.globalAlpha = b.dimmed ? 0.2 : 1;
          ctx.beginPath();
          ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
          ctx.fillStyle = b.isRapid ? '#f59e0b' : '#059669';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.3;
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = '900 7.4px -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('乗', bx, by + 0.4);
          ctx.restore();
        }
      }

      ctx.restore();
    }

    // 6c) 警告「×」・パルス強調・スキャンライン（盤面全体にクリップ）
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop - 8, plotRight - plotLeft, (plotBottom - plotTop) + 16);
    ctx.clip();

    const pulseScale = 1 + 0.12 * Math.sin(state.pulsePhase);
    for (const c of evaluation.conflicts) {
      const yU = getStationY(rows, c.u, c.isBranchEdge);
      const yV = getStationY(rows, c.v, c.isBranchEdge);
      const cy = yU + (yV - yU) * c.frac;

      for (const off of [-cyc, 0, cyc]) {
        const tPos = c.time + off;
        if (tPos < tMin - 2 || tPos > tMax + 2) continue;
        const cx = timeToX(tPos, state, stage);
        const r = 7.8 * pulseScale;

        const isCross = c.kind === 'cross';
        ctx.save();
        if (isCross) {
          // 交差・単線支障：ライトは黒丸黒ペケ、ダークは白縁・高コントラスト丸✕で視認性を確保
          ctx.beginPath();
          ctx.arc(cx, cy, r + 0.8, 0, Math.PI * 2);
          ctx.strokeStyle = isDark ? 'rgba(248, 250, 252, 0.95)' : 'rgba(255, 255, 255, 0.88)';
          ctx.lineWidth = 2.0;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = isDark ? 'rgba(248, 250, 252, 0.88)' : 'rgba(15, 23, 42, 0.28)';
          ctx.fill();
          ctx.strokeStyle = isDark ? '#f8fafc' : '#0f172a';
          ctx.lineWidth = 2.2;
          ctx.stroke();

          const d = 3.2 * pulseScale;
          ctx.beginPath();
          ctx.moveTo(cx - d, cy - d);
          ctx.lineTo(cx + d, cy + d);
          ctx.moveTo(cx + d, cy - d);
          ctx.lineTo(cx - d, cy + d);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2.3;
          ctx.lineCap = 'round';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = '#dc2626';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.9;
          ctx.stroke();

          const d = 3.0 * pulseScale;
          ctx.beginPath();
          ctx.moveTo(cx - d, cy - d);
          ctx.lineTo(cx + d, cy + d);
          ctx.moveTo(cx + d, cy - d);
          ctx.lineTo(cx - d, cy + d);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    if (state.focusHighlight) {
      const fh = state.focusHighlight;
      const elapsed = performance.now() - fh.startTime;
      if (elapsed < fh.duration) {
        const prog = elapsed / fh.duration;
        const fade = prog < 0.78 ? 1 : (1 - (prog - 0.78) / 0.22);
        const w1 = (elapsed % 700) / 700;
        const w2 = ((elapsed + 350) % 700) / 700;

        const fx = timeToX(fh.time, state, stage);
        const yU = getStationY(rows, fh.u, fh.isBranchRow);
        const yV = getStationY(rows, fh.v, fh.isBranchRow);
        const fy = yU + (yV - yU) * fh.frac;

        ctx.save();
        [w1, w2].forEach(wv => {
          ctx.beginPath();
          ctx.arc(fx, fy, 9 + wv * 27, 0, Math.PI * 2);
          ctx.strokeStyle = fh.color;
          ctx.globalAlpha = (1 - wv) * 0.9 * fade;
          ctx.lineWidth = 3.2;
          ctx.stroke();
        });
        ctx.beginPath();
        ctx.arc(fx, fy, 12.5, 0, Math.PI * 2);
        ctx.strokeStyle = fh.color;
        ctx.globalAlpha = 0.95 * fade;
        ctx.lineWidth = 2.8;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(fx, plotTop);
        ctx.lineTo(fx, plotBottom);
        ctx.strokeStyle = fh.color;
        ctx.globalAlpha = 0.25 * fade;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      } else {
        state.focusHighlight = null;
      }
    }

    if (state.isPlaying) {
      const sx = timeToX(state.simTime, state, stage);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(sx, plotTop);
      ctx.lineTo(sx, plotBottom);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    if (state.isPlaying) {
      const sx = timeToX(state.simTime, state, stage);
      if (sx >= plotLeft && sx <= plotRight) {
        ctx.fillStyle = '#dc2626';
        fillRoundRect(ctx, sx - 18, 2, 36, 13.5, 4);
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatMMSS(state.simTime), sx, 9);
      }
    }
  }

  /* ==================== ポインタヒットテスト ==================== */
  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function hitTestTrain(px, py, { stage, trains, selectedTrain, state, isTypeVisible, isDirDimmed = () => false }) {
    const cyc = getCycle(stage);
    const { rows } = getDiagramRows(stage);
    const selId = selectedTrain ? selectedTrain.id : null;
    const cycleShifts = getDynamicCycleShifts(stage, trains);

    let bestTrain = null;
    let bestDist = 18;

    for (const tr of trains) {
      if (!isTypeVisible(tr.type) || isDirDimmed(tr)) continue;
      for (const shift of cycleShifts) {
        const sch = computeSchedule(tr, stage, shift * cyc);
        const parts = getTrainDrawParts(sch, stage, rows, state);
        for (const pts of parts.polylines) {
          for (let i = 0; i < pts.length - 1; i++) {
            const d = distToSegment(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
            const adj = tr.id === selId ? d - 2 : d;
            if (adj < bestDist) {
              bestDist = adj;
              bestTrain = tr;
            }
          }
        }
      }
    }
    return bestTrain;
  }

  global.SujiyaCanvas = {
    dLayout,
    setupCanvas,
    fillRoundRect,
    strokeRoundRect,
    getViewTimeBounds,
    timeToX,
    xToTimeDelta,
    getDiagramRows,
    renderRouteMap,
    renderDiagram,
    hitTestTrain
  };
})(window);
