(function (global) {
  'use strict';

  /* =========================================================================
   * 汎用ダイヤ計算 ＆ 物理線区ベースの厳密判定エンジン（DOM非依存）
   * ========================================================================= */
  const {
    DEFAULT_CYCLE,
    CYCLE_SHIFTS,
    MIN_HEADWAY,
    FREIGHT_SIDING_MARGIN,
    FREIGHT_MIN_DWELL,
    CROSS_MARGIN,
    TURNAROUND_MIN,
    SINGLE_EXCHANGE_MARGIN,
    SHARED_SIDING_MARGIN,
    EPS,
    TYPE_RANK,
    getCycle
  } = global.SujiyaData;

  const modCycle = (v, cyc = DEFAULT_CYCLE) => ((v % cyc) + cyc) % cyc;

  function modDiff(t1, t2, cyc = DEFAULT_CYCLE) {
    const d = Math.abs(t1 - t2) % cyc;
    return Math.min(d, cyc - d);
  }

  function formatMMSS(units) {
    const totalSec = Math.round(units * 30);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatShortMS(units) {
    const totalSec = Math.max(0, Math.round(units * 30));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function getTrainDir(train) {
    return (train && train.dir) || 'down';
  }

  function getDirLabel(train) {
    return getTrainDir(train) === 'up' ? '上り' : '下り';
  }

  function getBranchStartIdx(stage) {
    return stage.branchStartIdx || 7;
  }

  function getMainEndIdx(stage) {
    return stage.hasBranch ? (getBranchStartIdx(stage) - 1) : (stage.stations.length - 1);
  }

  function isBranchStationIdx(stage, s) {
    return !!(stage.hasBranch && s >= getBranchStartIdx(stage));
  }

  function isFreightOnlySiding(stage, s) {
    return !!(stage.freightOnlySidings && stage.freightOnlySidings.includes(s));
  }

  function isSharedSidingStation(stage, s) {
    return !!(stage.stationTypes && stage.stationTypes[s] === 'sharedSiding');
  }

  /**
   * 指定駅で待避可能か（固定スジ・待避不可特急・貨物専用中線・停車駅を制御）
   */
  function canTrainSidingAt(train, stage, s) {
    if (train.locked || train.noSiding) return false;
    if (!stage.sidingStations.includes(s)) return false;
    const idxInRoute = train.route.indexOf(s);
    if (idxInRoute <= 0 || idxInRoute >= train.route.length - 1) return false;
    if (isFreightOnlySiding(stage, s)) {
      return train.type === 'freight';
    }
    if (train.type === 'freight') return true;
    return train.stops.includes(s);
  }

  function usesSidingAt(train, stage, s) {
    if (!canTrainSidingAt(train, stage, s)) return false;
    return ((train.dwells && train.dwells[s]) || 0) > 0;
  }

  function isBranchTrain(train, stage) {
    const brStart = getBranchStartIdx(stage);
    return !!(stage.hasBranch && train.route.some(s => s >= brStart));
  }

  function computeSchedule(train, stage, offset = 0) {
    const arr = {};
    const dep = {};
    const edges = {};
    const route = train.route;
    const startS = route[0];
    const endS = route[route.length - 1];

    arr[startS] = train.depA + offset;
    dep[startS] = train.depA + offset;

    for (const seg of train.segments) {
      const iFrom = route.indexOf(seg.from);
      const iTo = route.indexOf(seg.to);
      const span = iTo - iFrom;
      const startT = dep[seg.from];

      for (let k = 1; k <= span; k++) {
        const prevS = route[iFrom + k - 1];
        const currS = route[iFrom + k];
        const prevT = startT + seg.run * ((k - 1) / span);
        const currT = startT + seg.run * (k / span);
        arr[currS] = currT;

        if (k === span && currS !== endS) {
          if (train.type === 'freight') {
            const ext = canTrainSidingAt(train, stage, currS) ? ((train.dwells && train.dwells[currS]) || 0) : 0;
            dep[currS] = currT + ext;
          } else if (train.stops.includes(currS)) {
            const ext = canTrainSidingAt(train, stage, currS) ? ((train.dwells && train.dwells[currS]) || 0) : 0;
            dep[currS] = currT + 1 + ext;
          } else {
            dep[currS] = currT;
          }
        } else {
          dep[currS] = currT;
        }
        edges[`${prevS}-${currS}`] = { u: prevS, v: currS, depU: prevT, arrV: currT };
      }
    }

    return { train, offset, arr, dep, edges, startS, endS };
  }

  function pickEditableTrain(trA, trB) {
    if (!trA.locked && trB.locked) return trA.id;
    if (trA.locked && !trB.locked) return trB.id;
    if (trA.type === 'local' && trB.type !== 'local') return trA.id;
    if (trB.type === 'local' && trA.type !== 'local') return trB.id;
    return trA.id;
  }

  function calcMaxGapDetail(entries, cyc = DEFAULT_CYCLE) {
    if (entries.length === 0) return { gap: cyc, from: null, to: null };
    const sorted = [...entries].sort((a, b) => a.time - b.time);
    if (sorted.length === 1) return { gap: cyc, from: sorted[0], to: sorted[0] };
    let maxGap = -1;
    let worstFrom = sorted[0];
    let worstTo = sorted[1];
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i];
      const nxt = (i + 1 < sorted.length) ? sorted[i + 1] : { ...sorted[0], time: sorted[0].time + cyc };
      const gap = nxt.time - cur.time;
      if (gap > maxGap) {
        maxGap = gap;
        worstFrom = cur;
        worstTo = (i + 1 < sorted.length) ? sorted[i + 1] : sorted[0];
      }
    }
    return { gap: maxGap, from: worstFrom, to: worstTo };
  }

  function formatStationList(stage, indices) {
    if (indices.length === 0) return '';
    if (indices.length === 1) return `${stage.stations[indices[0]]}駅`;
    const sorted = [...indices].sort((a, b) => a - b);
    let contiguous = true;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] !== sorted[i - 1] + 1) { contiguous = false; break; }
    }
    if (contiguous && sorted.length >= 2) {
      return `${stage.stations[sorted[0]]}〜${stage.stations[sorted[sorted.length - 1]]}駅`;
    }
    return sorted.map(i => stage.stations[i]).join('・') + '駅';
  }

  function intervalsOverlapMod(a1, b1, a2, b2, cyc) {
    const minSh = Math.floor((a1 - b2) / cyc) - 1;
    const maxSh = Math.ceil((b1 - a2) / cyc) + 1;
    for (let sh = minSh; sh <= maxSh; sh++) {
      const s2 = a2 + sh * cyc;
      const e2 = b2 + sh * cyc;
      if (b1 > s2 + EPS && e2 > a1 + EPS) {
        const ovStart = Math.max(a1, s2);
        const ovEnd = Math.min(b1, e2);
        return { overlap: true, midTime: modCycle((ovStart + ovEnd) / 2, cyc) };
      }
    }
    return { overlap: false, midTime: 0 };
  }

  /**
   * 自動編成数カウント（A面用）
   */
  function evaluateFleet(stage, schedules) {
    const rule = stage.fleetRule;
    if (!rule) return null;
    const cyc = getCycle(stage);
    const rmin = rule.minTurnaround || TURNAROUND_MIN;

    let sRun = 0;
    for (const sch of Object.values(schedules)) {
      sRun += sch.arr[sch.endS] - sch.dep[sch.startS];
    }

    let wSum = 0;
    const fleetLinks = [];
    let worstTurnaround = null;

    for (const term of rule.terminals) {
      const arrs = Object.values(schedules)
        .filter(sch => sch.endS === term)
        .map(sch => ({ train: sch.train, time: modCycle(sch.arr[term], cyc) }))
        .sort((a, b) => a.time - b.time);

      const deps = Object.values(schedules)
        .filter(sch => sch.startS === term)
        .map(sch => ({ train: sch.train, time: modCycle(sch.dep[term], cyc) }))
        .sort((a, b) => a.time - b.time);

      const k = Math.min(arrs.length, deps.length);
      if (k === 0) continue;

      let bestW = Infinity;
      let bestShift = 0;
      for (let s = 0; s < k; s++) {
        let sumW = 0;
        for (let i = 0; i < k; i++) {
          const dItem = deps[(i + s) % k];
          const rawDiff = dItem.time - arrs[i].time - rmin;
          const w = modCycle(rawDiff + EPS, cyc) - EPS + rmin;
          sumW += w;
        }
        if (sumW < bestW) {
          bestW = sumW;
          bestShift = s;
        }
      }

      wSum += bestW;
      for (let i = 0; i < k; i++) {
        const aItem = arrs[i];
        const dItem = deps[(i + bestShift) % k];
        const rawDiff = dItem.time - aItem.time - rmin;
        const wait = Math.max(rmin, modCycle(rawDiff + EPS, cyc) - EPS + rmin);
        const link = {
          terminal: term,
          fromTrain: aItem.train,
          toTrain: dItem.train,
          arrTime: aItem.time,
          depTime: dItem.time,
          wait
        };
        fleetLinks.push(link);
        if (!worstTurnaround || wait > worstTurnaround.wait) {
          worstTurnaround = link;
        }
      }
    }

    const fleetCount = Math.round((sRun + wSum) / cyc);
    return {
      rule,
      fleetCount,
      fleetLinks,
      worstTurnaround,
      okClear: fleetCount <= rule.maxClear,
      okStar3: fleetCount <= rule.maxStar3
    };
  }

  /**
   * 棒線駅をまたぐ単線区間名フォーマット（例: B駅をまたぐ A〜C駅間）
   */
  function formatSingleSpanLabel(stage, edgeIdx) {
    let left = edgeIdx;
    let right = edgeIdx + 1;
    if (stage.stationTypes) {
      while (left > 0 && stage.stationTypes[left] === 'plain' && stage.trackTypes[left - 1] === 'single') {
        left--;
      }
      while (right < stage.stations.length - 1 && stage.stationTypes[right] === 'plain' && stage.trackTypes[right] === 'single') {
        right++;
      }
    }
    return `${stage.stations[left]}〜${stage.stations[right]}駅間`;
  }

  function getDynamicCycleShifts(stage, trains) {
    const cyc = getCycle(stage);
    let maxSpanUnits = cyc;
    for (const tr of (trains || [])) {
      const baseSch = computeSchedule(tr, stage, 0);
      const span = (baseSch.arr[baseSch.endS] - baseSch.dep[baseSch.startS]) + (baseSch.dep[baseSch.startS] || 0);
      if (span > maxSpanUnits) maxSpanUnits = span;
    }
    const extraCycles = Math.max(2, Math.ceil(maxSpanUnits / cyc) + 1);
    const shifts = [];
    for (let sh = -extraCycles; sh <= extraCycles; sh++) shifts.push(sh);
    return shifts;
  }

  function evaluateStage(stage, trains) {
    const cyc = getCycle(stage);
    const mainEndIdx = getMainEndIdx(stage);
    const brStartIdx = getBranchStartIdx(stage);
    const schedules = {};
    const instances = [];

    for (const tr of trains) {
      schedules[tr.id] = computeSchedule(tr, stage, 0);
    }
    const evalShifts = getDynamicCycleShifts(stage, trains);

    for (const tr of trains) {
      for (const shift of evalShifts) {
        instances.push(computeSchedule(tr, stage, shift * cyc));
      }
    }

    const conflicts = [];
    const conflictKeys = new Set();
    const safetyIssueMap = new Map();
    const crossViolationStations = new Set();

    const pushConflictMarker = (u, v, frac, rawTime, isBranchEdge, kind = 'safety') => {
      const normT = modCycle(rawTime, cyc);
      const key = `${kind}_${u}_${v}_${Math.round(frac * 4)}_${Math.round(normT * 2)}`;
      if (!conflictKeys.has(key)) {
        conflictKeys.add(key);
        conflicts.push({ u, v, frac, time: normT, isBranchEdge, kind });
      }
    };

    const registerSafetyIssue = (dedupKey, severity, issueObj) => {
      const existing = safetyIssueMap.get(dedupKey);
      if (!existing || severity > existing.severity) {
        safetyIssueMap.set(dedupKey, { severity, issue: issueObj });
      }
    };

    const baseInstances = instances.filter(ins => ins.offset === 0);

    // 0) 貨物列車の待避最小時間チェック（長編成のため待避時は6:00＝12マス以上必要）
    for (const a of baseInstances) {
      if (a.train.type !== 'freight') continue;
      for (const s of stage.sidingStations) {
        if (!canTrainSidingAt(a.train, stage, s)) continue;
        const dw = (a.train.dwells && a.train.dwells[s]) || 0;
        if (dw > 0 && dw < FREIGHT_MIN_DWELL - EPS) {
          const midT = modCycle((a.arr[s] + a.dep[s]) / 2, cyc);
          const stName = stage.stations[s];
          pushConflictMarker(s, s, 0, midT, false, 'safety');
          registerSafetyIssue(`${a.train.id}_freightDwell_${s}`, 96, {
            category: 'safety',
            tag: '安全違反',
            text: `${stName}駅で貨物 ${a.train.short} の待避時間が ${formatShortMS(dw)} です（長編成のため待避時は6:00以上必要）`,
            sub: '貨物待避時は進入3:00＋進出3:00＝最低6:00（不要なら0:00）に設定してください',
            targetTrainId: a.train.locked ? null : a.train.id,
            focusU: s, focusV: s, focusFrac: 0, isBranchRow: false, focusTime: midT
          });
        }
      }
    }

    // 1) 同方向列車間のエッジ交差・時隔不足・駅進入・待避重複チェック
    for (const a of baseInstances) {
      const dirA = getTrainDir(a.train);
      for (const b of instances) {
        if (a.train.id === b.train.id && b.offset === 0) continue;
        if (dirA !== getTrainDir(b.train)) continue;

        const pairIds = [a.train.id, b.train.id].sort();
        const pairKey = pairIds.join('_');

        // 1a) 共通有向物理エッジでの交差・時隔不足
        for (const edgeKey of Object.keys(a.edges)) {
          const eB = b.edges[edgeKey];
          if (!eB) continue;
          const eA = a.edges[edgeKey];
          const d1 = eA.depU, a1 = eA.arrV;
          const d2 = eB.depU, a2 = eB.arrV;

          const aLeads = (d2 - d1 >= MIN_HEADWAY - EPS) && (a2 - a1 >= MIN_HEADWAY - EPS);
          const bLeads = (d1 - d2 >= MIN_HEADWAY - EPS) && (a1 - a2 >= MIN_HEADWAY - EPS);

          if (!aLeads && !bLeads) {
            const isBranchEdge = isBranchStationIdx(stage, eA.u) || isBranchStationIdx(stage, eA.v);
            const isCross = (d1 - d2) * (a1 - a2) <= EPS;
            const midT = (Math.max(d1, d2) + Math.min(a1, a2)) / 2;
            const uName = stage.stations[eA.u];
            const vName = stage.stations[eA.v];

            if (isCross) {
              const denom = (a1 - d1) - (a2 - d2);
              let frac = 0.5;
              let crossT = midT;
              if (Math.abs(denom) > EPS) {
                frac = Math.max(0.05, Math.min(0.95, (d2 - d1) / denom));
                crossT = d1 + (a1 - d1) * frac;
              }
              pushConflictMarker(eA.u, eA.v, frac, crossT, isBranchEdge);
              const lead = d1 <= d2 ? a.train : b.train;
              const follow = d1 <= d2 ? b.train : a.train;
              registerSafetyIssue(`${pairKey}_cross`, 100 - eA.u * 0.1, {
                category: 'safety',
                tag: '安全違反',
                text: `${uName}〜${vName}駅間で ${lead.short} と ${follow.short} が交差しています（待避駅以外では追い越し不可）`,
                sub: `発生時刻 ${formatMMSS(modCycle(crossT, cyc))} ごろ`,
                targetTrainId: pickEditableTrain(a.train, b.train),
                focusU: eA.u,
                focusV: eA.v,
                focusFrac: frac,
                isBranchRow: isBranchEdge,
                focusTime: modCycle(crossT, cyc)
              });
            } else {
              const gapD = Math.abs(d1 - d2);
              const gapA = Math.abs(a1 - a2);
              const minGap = Math.min(gapD, gapA);
              const atStart = gapD <= gapA;
              const focusS = atStart ? eA.u : eA.v;
              const focusT = atStart ? (d1 + d2) / 2 : (a1 + a2) / 2;
              const firstTr = (atStart ? d1 <= d2 : a1 <= a2) ? a.train : b.train;
              const secondTr = firstTr === a.train ? b.train : a.train;
              const focusBr = isBranchStationIdx(stage, focusS);
              pushConflictMarker(eA.u, eA.v, atStart ? 0.15 : 0.85, focusT, isBranchEdge);

              registerSafetyIssue(`${pairKey}_headway`, 50 - minGap, {
                category: 'safety',
                tag: '安全違反',
                text: `${stage.stations[focusS]}駅付近で ${firstTr.short} と ${secondTr.short} の間隔が ${formatShortMS(minGap)} です（2:00以上必要）`,
                sub: `${uName}〜${vName}駅間・時刻 ${formatMMSS(modCycle(focusT, cyc))} ごろ`,
                targetTrainId: pickEditableTrain(a.train, b.train),
                focusU: focusS,
                focusV: focusS,
                focusFrac: 0,
                isBranchRow: focusBr,
                focusTime: modCycle(focusT, cyc)
              });
            }
          }
        }

        // 1b) 同方向・共通経由駅での待避・合流・待避線重複チェック
        for (const s of a.train.route) {
          if (b.arr[s] === undefined) continue;
          const isSidingStation = stage.sidingStations.includes(s);
          const isFreightOnly = isFreightOnlySiding(stage, s);
          const aIsEnd = (s === a.startS || s === a.endS);
          const bIsEnd = (s === b.startS || s === b.endS);
          if (aIsEnd && bIsEnd && !isSidingStation) continue;

          const ar1 = a.arr[s], dp1 = a.dep[s];
          const ar2 = b.arr[s], dp2 = b.dep[s];
          const aSiding = usesSidingAt(a.train, stage, s);
          const bSiding = usesSidingAt(b.train, stage, s);
          const stName = stage.stations[s];
          const isBrRow = isBranchStationIdx(stage, s);

          if (!isSidingStation || (!aSiding && !bSiding)) {
            const aLeads = (ar2 - ar1 >= MIN_HEADWAY - EPS) && (dp2 - dp1 >= MIN_HEADWAY - EPS);
            const bLeads = (ar1 - ar2 >= MIN_HEADWAY - EPS) && (dp1 - dp2 >= MIN_HEADWAY - EPS);
            if (!aLeads && !bLeads) {
              const midT = (ar1 + ar2) / 2;
              pushConflictMarker(s, s, 0, midT, isBrRow);
              const isCrossSt = (ar1 - ar2) * (dp1 - dp2) <= EPS;
              const minGap = Math.min(Math.abs(ar1 - ar2), Math.abs(dp1 - dp2));
              const firstTr = ar1 <= ar2 ? a.train : b.train;
              const secondTr = firstTr === a.train ? b.train : a.train;

              if (isCrossSt) {
                const reasonText = isSidingStation
                  ? (isFreightOnly
                    ? 'ここは貨物専用中線です。貨物を待避させるか旅客待避駅を使ってください'
                    : '待避時間を増やして待避線へ逃がしてください')
                  : '待避駅以外では追い越し不可';

                registerSafetyIssue(`${pairKey}_cross`, 95 - s * 0.1, {
                  category: 'safety',
                  tag: '安全違反',
                  text: `${stName}駅で ${firstTr.short} と ${secondTr.short} が本線で交差しています（${reasonText}）`,
                  sub: `発生時刻 ${formatMMSS(modCycle(midT, cyc))} ごろ`,
                  targetTrainId: pickEditableTrain(a.train, b.train),
                  focusU: s, focusV: s, focusFrac: 0, isBranchRow: isBrRow, focusTime: modCycle(midT, cyc)
                });
              } else {
                registerSafetyIssue(`${pairKey}_headway`, 50 - minGap, {
                  category: 'safety',
                  tag: '安全違反',
                  text: `${stName}駅付近で ${firstTr.short} と ${secondTr.short} の間隔が ${formatShortMS(minGap)} です（2:00以上必要）`,
                  sub: `発生時刻 ${formatMMSS(modCycle(midT, cyc))} ごろ`,
                  targetTrainId: pickEditableTrain(a.train, b.train),
                  focusU: s, focusV: s, focusFrac: 0, isBranchRow: isBrRow, focusTime: modCycle(midT, cyc)
                });
              }
            }
          } else if (aSiding && bSiding) {
            if (isSharedSidingStation(stage, s)) continue;
            const aLeads = (ar2 - dp1 >= SHARED_SIDING_MARGIN - EPS) && (ar2 - ar1 >= MIN_HEADWAY - EPS) && (dp2 - dp1 >= MIN_HEADWAY - EPS);
            const bLeads = (ar1 - dp2 >= SHARED_SIDING_MARGIN - EPS) && (ar1 - ar2 >= MIN_HEADWAY - EPS) && (dp1 - dp2 >= MIN_HEADWAY - EPS);
            if (!aLeads && !bLeads) {
              const midT = (Math.max(ar1, ar2) + Math.min(dp1, dp2)) / 2;
              pushConflictMarker(s, s, 0, midT, isBrRow);
              const tr1 = ar1 <= ar2 ? a : b;
              const tr2 = tr1 === a ? b : a;
              registerSafetyIssue(`${pairKey}_sidingOverlap_${s}`, 90, {
                category: 'safety',
                tag: '安全違反',
                text: `${stName}駅の待避線で ${tr1.train.short}（${formatMMSS(modCycle(tr1.arr[s], cyc))}〜${formatMMSS(modCycle(tr1.dep[s], cyc))}）と ${tr2.train.short}（${formatMMSS(modCycle(tr2.arr[s], cyc))}〜${formatMMSS(modCycle(tr2.dep[s], cyc))}）が重複／間隔不足です`,
                sub: '同一待避線の利用は前後1:00以上の空きが必要です',
                targetTrainId: pickEditableTrain(a.train, b.train),
                focusU: s, focusV: s, focusFrac: 0, isBranchRow: isBrRow, focusTime: modCycle(midT, cyc)
              });
            }
          } else {
            const isFreightSiding = (aSiding && a.train.type === 'freight') || (bSiding && b.train.type === 'freight');
            const reqMargin = isFreightSiding ? FREIGHT_SIDING_MARGIN : MIN_HEADWAY;
            const gapArr = Math.abs(ar1 - ar2);
            const gapDep = Math.abs(dp1 - dp2);
            const arrOk = gapArr >= reqMargin - EPS;
            const depOk = gapDep >= reqMargin - EPS;
            if (!arrOk || !depOk) {
              const sidingIns = aSiding ? a : b;
              const mainIns = aSiding ? b : a;
              const isArrIssue = !arrOk && (gapArr <= gapDep || depOk);
              const badGap = isArrIssue ? gapArr : gapDep;
              const midT = isArrIssue ? (ar1 + ar2) / 2 : (dp1 + dp2) / 2;
              const reqLabel = isFreightSiding ? '貨物待避は3:00' : '2:00';
              pushConflictMarker(s, s, 0, midT, isBrRow);
              registerSafetyIssue(`${pairKey}_sidingMargin_${s}`, 80 - badGap, {
                category: 'safety',
                tag: '安全違反',
                text: `${stName}駅で待避する ${sidingIns.train.short} と通過/発車する ${mainIns.train.short} の間隔が ${formatShortMS(badGap)} です（${reqLabel}以上必要）`,
                sub: `${isArrIssue ? '進入/分岐' : '発車/合流'}時の時隔不足・時刻 ${formatMMSS(modCycle(midT, cyc))} ごろ`,
                targetTrainId: pickEditableTrain(sidingIns.train, mainIns.train),
                focusU: s, focusV: s, focusFrac: 0, isBranchRow: isBrRow, focusTime: modCycle(midT, cyc)
              });
            }
          }
        }
      }
    }

    // 2) 達人A：交差支障（平面交差）チェック
    for (const cp of (stage.crossPoints || [])) {
      const s = cp.stationIdx;
      const margin = cp.margin || CROSS_MARGIN;
      const stName = stage.stations[s];

      if (cp.kind === 'terminal') {
        const isOriginSide = (s === 0);
        const downs = baseInstances.filter(ins => getTrainDir(ins.train) === 'down' && ins.arr[s] !== undefined);
        const ups = baseInstances.filter(ins => getTrainDir(ins.train) === 'up' && ins.dep[s] !== undefined);
        for (const da of downs) {
          for (const ub of ups) {
            const dnTime = isOriginSide ? da.dep[s] : da.arr[s];
            const upTime = isOriginSide ? ub.arr[s] : ub.dep[s];
            const diff = modDiff(dnTime, upTime, cyc);
            if (diff < margin - EPS) {
              crossViolationStations.add(s);
              const midT = modCycle(dnTime, cyc);
              pushConflictMarker(s, s, 0, midT, isBranchStationIdx(stage, s), 'cross');
              const pairKey = [da.train.id, ub.train.id].sort().join('_');
              const dnAct = isOriginSide ? '発' : '着';
              const upAct = isOriginSide ? '着' : '発';
              registerSafetyIssue(`${pairKey}_crossPt_${s}`, 110, {
                category: 'cross',
                tag: '平面交差',
                text: `${stName}駅で ${da.train.short}(下り ${formatMMSS(modCycle(dnTime, cyc))}${dnAct}) と ${ub.train.short}(上り ${formatMMSS(modCycle(upTime, cyc))}${upAct}) が交差支障です（差 ${formatShortMS(diff)} / 1:30以上必要）`,
                sub: `${stName}駅渡り線・時刻 ${formatMMSS(midT)} ごろ`,
                targetTrainId: pickEditableTrain(da.train, ub.train),
                focusU: s, focusV: s, focusFrac: 0, isBranchRow: isBranchStationIdx(stage, s), focusTime: midT
              });
            }
          }
        }
      } else if (cp.kind === 'branch') {
        const upBr = baseInstances.filter(ins => getTrainDir(ins.train) === 'up' && isBranchTrain(ins.train, stage) && ins.arr[s] !== undefined && ins.startS !== s);
        const dnMain = baseInstances.filter(ins => getTrainDir(ins.train) === 'down' && !isBranchTrain(ins.train, stage) && ins.dep[s] !== undefined && ins.endS !== s);
        for (const ua of upBr) {
          for (const db of dnMain) {
            const diff = modDiff(ua.arr[s], db.dep[s], cyc);
            if (diff < margin - EPS) {
              crossViolationStations.add(s);
              const midT = modCycle(ua.arr[s], cyc);
              pushConflictMarker(s, s, 0, midT, false, 'cross');
              const pairKey = [ua.train.id, db.train.id].sort().join('_');
              registerSafetyIssue(`${pairKey}_crossPt_${s}`, 110, {
                category: 'cross',
                tag: '平面交差',
                text: `${stName}駅分岐で ${ua.train.short}(上り支線 ${formatMMSS(modCycle(ua.arr[s], cyc))}着) と ${db.train.short}(下り本線 ${formatMMSS(modCycle(db.dep[s], cyc))}発) が平面交差です（差 ${formatShortMS(diff)} / 1:30以上必要）`,
                sub: `${stName}駅支線平面交差・時刻 ${formatMMSS(midT)} ごろ`,
                targetTrainId: pickEditableTrain(ua.train, db.train),
                focusU: s, focusV: s, focusFrac: 0, isBranchRow: false, focusTime: midT
              });
            }
          }
        }
      }
    }

    // 3) 達人B：単線区間正面衝突・棒線駅・上下共用中線重複チェック
    if (stage.trackTypes) {
      const m = SINGLE_EXCHANGE_MARGIN;
      for (let i = 0; i < stage.trackTypes.length; i++) {
        if (stage.trackTypes[i] !== 'single') continue;
        const ekDn = `${i}-${i + 1}`;
        const ekUp = `${i + 1}-${i}`;
        const downs = baseInstances.filter(ins => getTrainDir(ins.train) === 'down' && ins.edges[ekDn]);
        const ups = baseInstances.filter(ins => getTrainDir(ins.train) === 'up' && ins.edges[ekUp]);

        for (const da of downs) {
          const eD = da.edges[ekDn];
          for (const ub of ups) {
            const eU = ub.edges[ekUp];
            const ov = intervalsOverlapMod(eD.depU, eD.arrV + m, eU.depU, eU.arrV + m, cyc);
            if (ov.overlap) {
              pushConflictMarker(i, i + 1, 0.5, ov.midTime, false, 'cross');
              const pairKey = [da.train.id, ub.train.id].sort().join('_');
              const spanLbl = formatSingleSpanLabel(stage, i);
              registerSafetyIssue(`${pairKey}_single`, 105 - i * 0.05, {
                category: 'single',
                tag: '単線衝突',
                text: `${spanLbl}の単線区間で ${da.train.short}(下り) と ${ub.train.short}(上り) が衝突／交換時隔不足です（1:00以上必要）`,
                sub: `発生区間 ${stage.stations[i]}〜${stage.stations[i + 1]}・時刻 ${formatMMSS(ov.midTime)} ごろ`,
                targetTrainId: pickEditableTrain(da.train, ub.train),
                focusU: i, focusV: i + 1, focusFrac: 0.5, isBranchRow: false, focusTime: ov.midTime
              });
            }
          }
        }
      }
    }

    if (stage.stationTypes) {
      for (let s = 0; s < stage.stationTypes.length; s++) {
        const stType = stage.stationTypes[s];
        const stName = stage.stations[s];

        if (stType === 'plain') {
          const m = SINGLE_EXCHANGE_MARGIN;
          const downs = baseInstances.filter(ins => getTrainDir(ins.train) === 'down' && ins.arr[s] !== undefined);
          const ups = baseInstances.filter(ins => getTrainDir(ins.train) === 'up' && ins.arr[s] !== undefined);
          for (const da of downs) {
            for (const ub of ups) {
              const ov = intervalsOverlapMod(da.arr[s], da.dep[s] + m, ub.arr[s], ub.dep[s] + m, cyc);
              if (ov.overlap) {
                pushConflictMarker(s, s, 0, ov.midTime, false, 'cross');
                const pairKey = [da.train.id, ub.train.id].sort().join('_');
                registerSafetyIssue(`${pairKey}_single`, 104, {
                  category: 'single',
                  tag: '単線衝突',
                  text: `棒線駅 ${stName} で ${da.train.short}(下り) と ${ub.train.short}(上り) が交換できません`,
                  sub: `交換可能駅（[交] / [中]）までずらしてください・時刻 ${formatMMSS(ov.midTime)} ごろ`,
                  targetTrainId: pickEditableTrain(da.train, ub.train),
                  focusU: s, focusV: s, focusFrac: 0, isBranchRow: false, focusTime: ov.midTime
                });
              }
            }
          }
        } else if (stType === 'sharedSiding') {
          const m = SHARED_SIDING_MARGIN;
          const users = baseInstances.filter(ins => usesSidingAt(ins.train, stage, s));
          for (let i = 0; i < users.length; i++) {
            for (let j = i + 1; j < users.length; j++) {
              const u1 = users[i];
              const u2 = users[j];
              const ov = intervalsOverlapMod(u1.arr[s], u1.dep[s] + m, u2.arr[s], u2.dep[s] + m, cyc);
              if (ov.overlap) {
                pushConflictMarker(s, s, 0, ov.midTime, false);
                const pairKey = [u1.train.id, u2.train.id].sort().join('_');
                registerSafetyIssue(`${pairKey}_shared_${s}`, 98, {
                  category: 'shared',
                  tag: '中線重複',
                  text: `${stName}駅の上下共用中線で ${u1.train.short}(${getDirLabel(u1.train)} ${formatMMSS(modCycle(u1.arr[s], cyc))}〜${formatMMSS(modCycle(u1.dep[s], cyc))}) と ${u2.train.short}(${getDirLabel(u2.train)} ${formatMMSS(modCycle(u2.arr[s], cyc))}〜${formatMMSS(modCycle(u2.dep[s], cyc))}) が重なっています`,
                  sub: '共用中線は上下あわせて1本のみ進入可（前後1:00マージン必要）',
                  targetTrainId: pickEditableTrain(u1.train, u2.train),
                  focusU: s, focusV: s, focusFrac: 0, isBranchRow: false, focusTime: ov.midTime
                });
              }
            }
          }
        } else if (stType === 'exchange') {
          // 交換駅（2線構造）は上下あわせて最大2本まで同時在線可（交換マージン 1:00 込み）
          const m = SINGLE_EXCHANGE_MARGIN;
          const events = [];
          for (const ins of baseInstances) {
            if (ins.arr[s] === undefined) continue;
            const a0 = ins.arr[s];
            const d0 = ins.dep[s] + m;
            const kMin = Math.floor((0 - d0) / cyc);
            const kMax = Math.ceil((cyc - a0) / cyc);
            for (let k = kMin; k <= kMax; k++) {
              const ia = a0 + k * cyc;
              const id = d0 + k * cyc;
              if (id > EPS && ia < cyc - EPS) {
                events.push({ t: Math.max(0, ia), delta: 1, train: ins.train });
                events.push({ t: Math.min(cyc, id), delta: -1, train: ins.train });
              }
            }
          }
          events.sort((a, b) => (Math.abs(a.t - b.t) > EPS ? a.t - b.t : a.delta - b.delta));
          const active = [];
          for (const ev of events) {
            if (ev.delta === 1) {
              active.push(ev.train);
              if (active.length >= 3) {
                const hitTrains = active.slice(0, 3);
                const focusT = modCycle(ev.t, cyc);
                const names = hitTrains.map(t => t.short).join('・');
                const editable = hitTrains.find(t => !t.locked) || hitTrains[0];
                pushConflictMarker(s, s, 0, focusT, false, 'cross');
                registerSafetyIssue(`exchangeCap_${s}`, 103, {
                  category: 'single',
                  tag: '単線衝突',
                  text: `交換駅 ${stName}[交]（2線）に3本以上（${names}）が同時在線しています`,
                  sub: `2線駅では対向交換と追い越しを同時には行えません・時刻 ${formatMMSS(focusT)} ごろ`,
                  targetTrainId: editable && !editable.locked ? editable.id : null,
                  focusU: s, focusV: s, focusFrac: 0, isBranchRow: false, focusTime: focusT
                });
                break;
              }
            } else {
              const idx = active.indexOf(ev.train);
              if (idx >= 0) active.splice(idx, 1);
            }
          }
        }
      }
    }

    // 4) 診断リストの整理
    const conditionResults = [];
    const stationBadgeInfo = {};
    const issues = [];

    const sortedSafety = Array.from(safetyIssueMap.entries()).sort((a, b) => b[1].severity - a[1].severity);
    const crossedPairs = new Set();
    for (const [k] of sortedSafety) {
      if (k.includes('_cross') && !k.includes('_crossPt_')) crossedPairs.add(k.split('_cross')[0]);
    }
    for (const [k, v] of sortedSafety) {
      if (k.includes('_headway') && crossedPairs.has(k.split('_headway')[0])) continue;
      issues.push(v.issue);
    }

    // 5) 待ち時間条件を評価（上下線ステージでは方向別に算出して最悪値を採用）
    let allClearWaitOk = true;
    let allStar3WaitOk = true;
    const lineEndpoints = new Set([0, mainEndIdx, stage.stations.length - 1]);

    for (const cond of stage.waitConditions) {
      const dirsToCheck = stage.bidirectional ? ['down', 'up'] : ['down'];
      const perStation = cond.stations.map(s => {
        let worstDirDetail = null;
        let worstDir = 'down';
        for (const d of dirsToCheck) {
          const entries = [];
          for (const tr of trains) {
            if (stage.bidirectional && getTrainDir(tr) !== d) continue;
            if (!cond.types.includes(tr.type)) continue;
            if (!tr.stops.includes(s)) continue;
            const sch = schedules[tr.id];
            if (sch.arr[s] === undefined) continue;
            const isTerminal = (s === sch.endS);
            // 区間運転（F止など）は終着駅での出発待ちにカウントしない
            if (isTerminal && !lineEndpoints.has(s)) continue;
            const t = isTerminal ? sch.arr[s] : sch.dep[s];
            entries.push({ train: tr, time: modCycle(t, cyc), isTerminal });
          }
          if (entries.length === 0) continue;
          const det = calcMaxGapDetail(entries, cyc);
          if (!worstDirDetail || det.gap > worstDirDetail.gap) {
            worstDirDetail = det;
            worstDir = d;
          }
        }
        if (!worstDirDetail) worstDirDetail = { gap: cyc, from: null, to: null };
        return { stationIdx: s, dir: worstDir, ...worstDirDetail };
      });

      let worst = perStation[0];
      for (const d of perStation) {
        if (d.gap > worst.gap) worst = d;
        const prevBadge = stationBadgeInfo[d.stationIdx];
        if (!prevBadge || d.gap > prevBadge.gap) {
          stationBadgeInfo[d.stationIdx] = {
            gap: d.gap,
            clearLimit: cond.maxClear,
            star3Limit: cond.maxStar3
          };
        }
      }

      const okClear = worst.gap <= cond.maxClear + EPS;
      const okStar3 = worst.gap <= cond.maxStar3 + EPS;
      if (!okClear) allClearWaitOk = false;
      if (!okStar3) allStar3WaitOk = false;

      conditionResults.push({
        cond,
        perStation,
        worst,
        maxWait: worst.gap,
        worstStationName: stage.stations[worst.stationIdx],
        okClear,
        okStar3
      });

      const overList = perStation.filter(d => d.gap > cond.maxClear + EPS);
      if (overList.length > 0) {
        const groups = new Map();
        for (const d of overList) {
          const gKey = `${Math.round(d.gap * 2)}_${d.from ? d.from.train.id : ''}_${d.to ? d.to.train.id : ''}`;
          if (!groups.has(gKey)) groups.set(gKey, { gap: d.gap, stations: [], rep: d });
          groups.get(gKey).stations.push(d.stationIdx);
        }
        const sortedGroups = Array.from(groups.values()).sort((a, b) => b.gap - a.gap);
        for (const g of sortedGroups) {
          const rep = g.rep;
          const stLabel = formatStationList(stage, g.stations);
          const act = (rep.from && rep.from.isTerminal) ? '着' : '発';
          const dirTag = stage.bidirectional ? `(${rep.dir === 'up' ? '上り' : '下り'})` : '';
          const pairTxt = (rep.from && rep.to)
            ? `${rep.from.train.short}(${formatMMSS(rep.from.time)}${act}) → ${rep.to.train.short}(${formatMMSS(rep.to.time)}${act})`
            : '';
          const midFocusTime = (rep.from && rep.to) ? modCycle(rep.from.time + g.gap / 2, cyc) : 0;
          const targetId = (rep.to && !rep.to.train.locked)
            ? rep.to.train.id
            : ((rep.from && !rep.from.train.locked) ? rep.from.train.id : null);

          issues.push({
            category: 'wait',
            tag: '待ち時間オーバー',
            text: `${cond.label}${dirTag}：${stLabel}で ${formatShortMS(g.gap)} 待ち（目標 ${formatShortMS(cond.maxClear)}以内）`,
            sub: pairTxt ? `原因の隙間：${pairTxt}` : '',
            targetTrainId: targetId,
            focusU: rep.stationIdx,
            focusV: rep.stationIdx,
            focusFrac: 0,
            isBranchRow: isBranchStationIdx(stage, rep.stationIdx),
            focusTime: midFocusTime
          });
        }
      }
    }

    if (stage.hasBranch) {
      const brFrom = stage.branchFrom ?? 3;
      for (let s = 0; s <= brFrom; s++) {
        if (!stationBadgeInfo[s]) {
          const entries = trains
            .filter(t => t.type === 'local' && t.stops.includes(s) && (!stage.bidirectional || getTrainDir(t) === 'down'))
            .map(t => ({ train: t, time: modCycle(schedules[t.id].dep[s], cyc) }));
          const det = calcMaxGapDetail(entries, cyc);
          stationBadgeInfo[s] = { gap: det.gap, clearLimit: cyc, star3Limit: cyc, neutral: true };
        }
      }
    }

    // 6) 所要時間上限条件（durationConditions）の評価
    const durationResults = [];
    let allClearDurOk = true;
    let allStar3DurOk = true;

    for (const cond of (stage.durationConditions || [])) {
      const matching = trains.filter(tr => {
        if (cond.types && !cond.types.includes(tr.type)) return false;
        if (cond.trainIds && !cond.trainIds.includes(tr.id)) return false;
        return true;
      });
      let maxDur = 0;
      let worstTrain = matching[0] || null;
      for (const tr of matching) {
        const sch = schedules[tr.id];
        const dur = sch.arr[sch.endS] - sch.dep[sch.startS];
        if (dur > maxDur) {
          maxDur = dur;
          worstTrain = tr;
        }
      }

      const okClear = cond.star3Only ? true : (maxDur <= cond.maxClear + EPS);
      const okStar3 = maxDur <= cond.maxStar3 + EPS;
      if (!cond.star3Only && !okClear) allClearDurOk = false;
      if (!okStar3) allStar3DurOk = false;

      durationResults.push({
        cond,
        maxDur,
        worstTrain,
        okClear,
        okStar3
      });

      if (!cond.star3Only && !okClear && worstTrain) {
        issues.push({
          category: 'wait',
          tag: '所要時間オーバー',
          text: `${cond.label}：${worstTrain.short} が ${formatShortMS(maxDur)}（目標 ${formatShortMS(cond.maxClear)}以内）`,
          sub: '不要な待避時間を減らすか、待避駅を見直してください',
          targetTrainId: worstTrain.locked ? null : worstTrain.id,
          focusU: worstTrain.route[0],
          focusV: worstTrain.route[0],
          focusFrac: 0,
          isBranchRow: isBranchStationIdx(stage, worstTrain.route[0]),
          focusTime: modCycle(worstTrain.depA, cyc)
        });
      }
    }

    // 7) 達人A：自動編成数カウント（fleetRule）の評価
    const fleetResult = evaluateFleet(stage, schedules);
    const fleetClearOk = fleetResult ? fleetResult.okClear : true;
    const fleetStar3Ok = fleetResult ? fleetResult.okStar3 : true;

    if (fleetResult && !fleetResult.okClear) {
      const wt = fleetResult.worstTurnaround;
      const termName = wt ? stage.stations[wt.terminal] : '';
      issues.push({
        category: 'fleet',
        tag: '運用オーバー',
        text: `使用編成数 ${fleetResult.fleetCount}編成（目標 ${fleetResult.rule.maxClear}編成以内）`,
        sub: wt
          ? `最長折り返し：${termName}駅 ${wt.fromTrain.short}(${formatMMSS(wt.arrTime)}着) → ${wt.toTrain.short}(${formatMMSS(wt.depTime)}発・待ち ${formatShortMS(wt.wait)})`
          : '',
        targetTrainId: wt && !wt.toTrain.locked ? wt.toTrain.id : null,
        focusU: wt ? wt.terminal : 0,
        focusV: wt ? wt.terminal : 0,
        focusFrac: 0,
        isBranchRow: wt ? isBranchStationIdx(stage, wt.terminal) : false,
        focusTime: wt ? wt.depTime : 0
      });
    }

    // 8) 緩急接続（transferRule）の評価（上下線は同方向内のみで判定）
    const transfers = [];
    let transferOk = true;
    let requireTrainMet = true;

    if (stage.transferRule) {
      const rule = stage.transferRule;
      for (const s of rule.stations) {
        if (lineEndpoints.has(s)) continue;
        for (const sub of trains) {
          if (sub.type === 'freight') continue;
          if (!sub.stops.includes(s)) continue;
          const schSub = schedules[sub.id];
          if (schSub.arr[s] === undefined || s === schSub.startS) continue;
          const subDir = getTrainDir(sub);

          for (const sup of trains) {
            if (sup.type === 'freight') continue;
            if (getTrainDir(sup) !== subDir) continue;
            if ((TYPE_RANK[sup.type] || 0) <= (TYPE_RANK[sub.type] || 0)) continue;
            if (!sup.stops.includes(s)) continue;
            const schSup = schedules[sup.id];
            if (schSup.dep[s] === undefined || s === schSup.endS) continue;

            const dt = modCycle(schSup.dep[s] - schSub.arr[s], cyc);
            if (dt >= 1 - EPS && dt <= 8 + EPS) {
              transfers.push({
                sub,
                sup,
                dir: subDir,
                stationIdx: s,
                wait: dt,
                depTime: modCycle(schSup.dep[s], cyc),
                isRapid: sup.type === 'rapid'
              });
            }
          }
        }
      }

      if (rule.requireTrainAt) {
        const req = rule.requireTrainAt;
        requireTrainMet = transfers.some(t => t.sup.id === req.trainId && t.stationIdx === req.stationIdx);
      }
      transferOk = (transfers.length >= rule.minCount) && requireTrainMet;
    }

    const noConflict = conflicts.length === 0;
    const isClear = noConflict && allClearWaitOk && allClearDurOk && fleetClearOk;
    const isStar3 = noConflict && allStar3WaitOk && allStar3DurOk && fleetStar3Ok && transferOk;

    // 9) クリア済み＆★3未達時の「★3チャレンジ」項目生成
    if (isClear && !isStar3) {
      for (const res of conditionResults) {
        if (!res.okStar3) {
          const rep = res.worst;
          const act = (rep.from && rep.from.isTerminal) ? '着' : '発';
          const pairTxt = (rep.from && rep.to)
            ? `最長区間：${res.worstStationName}駅 ${rep.from.train.short}(${formatMMSS(rep.from.time)}${act}) → ${rep.to.train.short}(${formatMMSS(rep.to.time)}${act})`
            : '';
          issues.push({
            category: 'star3',
            tag: '★3チャレンジ',
            text: `クリア済み！${res.cond.label}を ${formatShortMS(res.cond.maxStar3)}以内 にすると★3獲得（現在 ${formatShortMS(res.maxWait)}）`,
            sub: pairTxt,
            targetTrainId: (rep.to && !rep.to.train.locked) ? rep.to.train.id : null,
            focusU: rep.stationIdx,
            focusV: rep.stationIdx,
            focusFrac: 0,
            isBranchRow: isBranchStationIdx(stage, rep.stationIdx),
            focusTime: rep.from ? modCycle(rep.from.time + rep.gap / 2, cyc) : 0
          });
        }
      }

      for (const res of durationResults) {
        if (!res.okStar3 && res.worstTrain) {
          issues.push({
            category: 'star3',
            tag: '★3チャレンジ',
            text: `クリア済み！${res.cond.label}を ${formatShortMS(res.cond.maxStar3)}以内 にすると★3獲得（現在 ${res.worstTrain.short}: ${formatShortMS(res.maxDur)}）`,
            sub: '待避時間を詰めて所要時間を短縮しましょう',
            targetTrainId: res.worstTrain.locked ? null : res.worstTrain.id,
            focusU: res.worstTrain.route[0],
            focusV: res.worstTrain.route[0],
            focusFrac: 0,
            isBranchRow: isBranchStationIdx(stage, res.worstTrain.route[0]),
            focusTime: modCycle(res.worstTrain.depA, cyc)
          });
        }
      }

      if (fleetResult && !fleetResult.okStar3) {
        const wt = fleetResult.worstTurnaround;
        const termName = wt ? stage.stations[wt.terminal] : '';
        issues.push({
          category: 'star3',
          tag: '★3チャレンジ',
          text: `クリア済み！使用編成を ${fleetResult.rule.maxStar3}編成以内 にすると★3獲得（現在 ${fleetResult.fleetCount}編成）`,
          sub: wt
            ? `最長折り返し：${termName}駅 ${wt.fromTrain.short}(${formatMMSS(wt.arrTime)}着) → ${wt.toTrain.short}(${formatMMSS(wt.depTime)}発・待ち ${formatShortMS(wt.wait)})`
            : '終端駅の折り返し待ち時間を詰めましょう',
          targetTrainId: wt && !wt.toTrain.locked ? wt.toTrain.id : null,
          focusU: wt ? wt.terminal : 0,
          focusV: wt ? wt.terminal : 0,
          focusFrac: 0,
          isBranchRow: wt ? isBranchStationIdx(stage, wt.terminal) : false,
          focusTime: wt ? wt.depTime : 0
        });
      }

      if (stage.transferRule && !transferOk) {
        const rule = stage.transferRule;
        const req = rule.requireTrainAt;
        if (req && !requireTrainMet) {
          const reqTr = trains.find(t => t.id === req.trainId);
          const reqSch = reqTr ? schedules[reqTr.id] : null;
          const focusT = reqSch && reqSch.dep[req.stationIdx] !== undefined ? modCycle(reqSch.dep[req.stationIdx], cyc) : 0;
          const stName = stage.stations[req.stationIdx];
          issues.push({
            category: 'star3',
            tag: '★3チャレンジ',
            text: `クリア済み！${stName}駅での ${req.trainId} への緩急接続が未成立です（現在 ${transfers.length}/${rule.minCount}回）`,
            sub: `${stName}駅に下位列車が ${req.trainId} 発車の0:30〜4:00前に到着するよう調整しましょう`,
            targetTrainId: null,
            focusU: req.stationIdx,
            focusV: req.stationIdx,
            focusFrac: 0,
            isBranchRow: false,
            focusTime: focusT
          });
        } else {
          const firstSt = rule.stations[0];
          issues.push({
            category: 'star3',
            tag: '★3チャレンジ',
            text: `クリア済み！${rule.label}（現在 ${transfers.length}/${rule.minCount}回）で★3獲得`,
            sub: `${formatStationList(stage, rule.stations)}で下位列車着 → 0:30〜4:00後に上位列車発を揃えましょう`,
            targetTrainId: null,
            focusU: firstSt,
            focusV: firstSt,
            focusFrac: 0,
            isBranchRow: false,
            focusTime: 0
          });
        }
      }
    }

    return {
      schedules,
      conflicts,
      issues,
      stationBadgeInfo,
      conditionResults,
      durationResults,
      fleetResult,
      crossViolationStations,
      transfers,
      transferOk,
      isClear,
      isStar3
    };
  }

  global.SujiyaEngine = {
    getCycle,
    modCycle,
    modDiff,
    formatMMSS,
    formatShortMS,
    getTrainDir,
    getDirLabel,
    getBranchStartIdx,
    getMainEndIdx,
    isBranchStationIdx,
    isFreightOnlySiding,
    isSharedSidingStation,
    canTrainSidingAt,
    usesSidingAt,
    isBranchTrain,
    computeSchedule,
    getDynamicCycleShifts,
    pickEditableTrain,
    calcMaxGapDetail,
    formatStationList,
    evaluateFleet,
    evaluateStage
  };
})(window);
