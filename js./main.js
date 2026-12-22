/**
 * Quoridor UI & Interactive Analyzer Controller
 */

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
const DIR_N = 1, DIR_S = 2, DIR_W = 4, DIR_E = 8;

// 게임 상태 관리
let gameHistory = []; // 각 턴의 스냅샷 배열
let moveHistory = []; // 둔 수 객체 배열
let viewPly = 0;      // 현재 보드에 표시 중인 수순 인덱스
let wallOrientation = 'H'; // 'H' 또는 'V'
let reviewData = null;     // 전체 대국 분석 결과
let latestEngineHint = null;
let analysisRequestId = 0;
let isEngineBusy = false;

// Web Worker 초기화 (GitHub Pages 및 HTTP 서버에서 백그라운드 스레드 실행)
let engineWorker = null;
try {
  engineWorker = new Worker('./js/worker.js');
} catch (err) {
  console.warn('Web Worker 로드 실패 (로컬 file:// 환경일 수 있습니다):', err);
}

// 보드 규칙 유틸리티 (UI 즉시 반응 및 합법수 하이라이트용)
function createEmptyBlocked() {
  const blocked = new Uint8Array(81);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const sq = r * 9 + c;
      if (r === 0) blocked[sq] |= DIR_N;
      if (r === 8) blocked[sq] |= DIR_S;
      if (c === 0) blocked[sq] |= DIR_W;
      if (c === 8) blocked[sq] |= DIR_E;
    }
  }
  return blocked;
}

function buildBoardArrays(snap) {
  const blocked = createEmptyBlocked();
  const wallGrid = new Uint8Array(64);
  for (const w of snap.walls) {
    const idx = w.wr * 8 + w.wc;
    const sq1 = w.wr * 9 + w.wc;
    if (w.type === 'H') {
      wallGrid[idx] = 1;
      blocked[sq1] |= DIR_S;
      blocked[sq1 + 1] |= DIR_S;
      blocked[sq1 + 9] |= DIR_N;
      blocked[sq1 + 10] |= DIR_N;
    } else {
      wallGrid[idx] = 2;
      blocked[sq1] |= DIR_E;
      blocked[sq1 + 9] |= DIR_E;
      blocked[sq1 + 1] |= DIR_W;
      blocked[sq1 + 10] |= DIR_W;
    }
  }
  return { blocked, wallGrid };
}

function shortestPathDistUI(startSq, goalRow, blocked) {
  if (((startSq / 9) | 0) === goalRow) return 0;
  const vis = new Uint8Array(81);
  const dist = new Int32Array(81);
  const q = [startSq];
  vis[startSq] = 1;
  let head = 0;
  while (head < q.length) {
    const curr = q[head++];
    const nd = dist[curr] + 1;
    const b = blocked[curr];
    const nexts = [
      !(b & DIR_N) ? curr - 9 : -1,
      !(b & DIR_S) ? curr + 9 : -1,
      !(b & DIR_W) ? curr - 1 : -1,
      !(b & DIR_E) ? curr + 1 : -1
    ];
    for (const nxt of nexts) {
      if (nxt >= 0 && !vis[nxt]) {
        if (((nxt / 9) | 0) === goalRow) return nd;
        vis[nxt] = 1;
        dist[nxt] = nd;
        q.push(nxt);
      }
    }
  }
  return -1;
}

function getLegalPawnDestinationsUI(snap) {
  if (isGameOver(snap)) return [];
  const { blocked } = buildBoardArrays(snap);
  const meSq = snap.turn === 0 ? snap.p0 : snap.p1;
  const oppSq = snap.turn === 0 ? snap.p1 : snap.p0;
  const b = blocked[meSq];
  const res = [];
  const dirs = [
    { bit: DIR_N, delta: -9, perp: [{ bit: DIR_W, delta: -1 }, { bit: DIR_E, delta: 1 }] },
    { bit: DIR_S, delta: 9,  perp: [{ bit: DIR_W, delta: -1 }, { bit: DIR_E, delta: 1 }] },
    { bit: DIR_W, delta: -1, perp: [{ bit: DIR_N, delta: -9 }, { bit: DIR_S, delta: 9 }] },
    { bit: DIR_E, delta: 1,  perp: [{ bit: DIR_N, delta: -9 }, { bit: DIR_S, delta: 9 }] }
  ];

  for (const d of dirs) {
    if (b & d.bit) continue;
    const nxt = meSq + d.delta;
    if (nxt !== oppSq) {
      res.push(nxt);
    } else {
      const oppB = blocked[oppSq];
      if (!(oppB & d.bit)) {
        res.push(oppSq + d.delta);
      } else {
        for (const p of d.perp) {
          if (!(oppB & p.bit)) res.push(oppSq + p.delta);
        }
      }
    }
  }
  return res;
}

function isWallPlacementLegalUI(snap, type, wr, wc) {
  if (isGameOver(snap)) return false;
  const myWalls = snap.turn === 0 ? snap.w0 : snap.w1;
  if (myWalls <= 0) return false;
  if (wr < 0 || wr >= 8 || wc < 0 || wc >= 8) return false;

  const { blocked, wallGrid } = buildBoardArrays(snap);
  const idx = wr * 8 + wc;
  if (wallGrid[idx] !== 0) return false;
  if (type === 'H') {
    if (wc > 0 && wallGrid[idx - 1] === 1) return false;
    if (wc < 7 && wallGrid[idx + 1] === 1) return false;
    const sq1 = wr * 9 + wc;
    blocked[sq1] |= DIR_S;
    blocked[sq1 + 1] |= DIR_S;
    blocked[sq1 + 9] |= DIR_N;
    blocked[sq1 + 10] |= DIR_N;
  } else {
    if (wr > 0 && wallGrid[idx - 8] === 2) return false;
    if (wr < 7 && wallGrid[idx + 8] === 2) return false;
    const sq1 = wr * 9 + wc;
    blocked[sq1] |= DIR_E;
    blocked[sq1 + 9] |= DIR_E;
    blocked[sq1 + 1] |= DIR_W;
    blocked[sq1 + 10] |= DIR_W;
  }

  return (
    shortestPathDistUI(snap.p0, 0, blocked) !== -1 &&
    shortestPathDistUI(snap.p1, 8, blocked) !== -1
  );
}

function isGameOver(snap) {
  return ((snap.p0 / 9) | 0) === 0 || ((snap.p1 / 9) | 0) === 8;
}

function moveToNotation(move) {
  if (move.kind === 'P') {
    const r = (move.to / 9) | 0;
    const c = move.to % 9;
    return FILES[c] + (9 - r);
  }
  return `${move.type}-${FILES[move.wc]}${8 - move.wr}`;
}

function parseNotation(token, snap) {
  token = token.trim();
  if (!token) return null;
  if (token.startsWith('H-') || token.startsWith('V-')) {
    const type = token[0];
    const fileIdx = FILES.indexOf(token[2]);
    const rankNum = parseInt(token[3], 10);
    const wr = 8 - rankNum;
    const wc = fileIdx;
    if (isWallPlacementLegalUI(snap, type, wr, wc)) {
      return { kind: 'W', type, wr, wc };
    }
    return null;
  } else {
    const fileIdx = FILES.indexOf(token[0]);
    const rankNum = parseInt(token[1], 10);
    const r = 9 - rankNum;
    const c = fileIdx;
    const to = r * 9 + c;
    const legalDests = getLegalPawnDestinationsUI(snap);
    if (legalDests.includes(to)) {
      const from = snap.turn === 0 ? snap.p0 : snap.p1;
      return { kind: 'P', from, to };
    }
    return null;
  }
}

// 초기 국면 생성
function createInitialSnapshot() {
  return {
    p0: 8 * 9 + 4, // e1 (White)
    p1: 0 * 9 + 4, // e9 (Black)
    w0: 10,
    w1: 10,
    turn: 0,
    walls: []
  };
}

function cloneSnapshot(snap) {
  return {
    p0: snap.p0,
    p1: snap.p1,
    w0: snap.w0,
    w1: snap.w1,
    turn: snap.turn,
    walls: snap.walls.map((w) => ({ ...w }))
  };
}

function applyMoveToSnapshot(snap, move) {
  const next = cloneSnapshot(snap);
  if (move.kind === 'P') {
    if (next.turn === 0) next.p0 = move.to;
    else next.p1 = move.to;
  } else {
    next.walls.push({ type: move.type, wr: move.wr, wc: move.wc });
    if (next.turn === 0) next.w0--;
    else next.w1--;
  }
  next.turn ^= 1;
  return next;
}

// 수 실행 (유저 클릭 또는 AI 응수)
function executeMove(move, isAiMove = false) {
  // 과거 수순을 복기하다가 새 수를 두면 이후 분기 덮어쓰기
  if (viewPly < moveHistory.length) {
    gameHistory = gameHistory.slice(0, viewPly + 1);
    moveHistory = moveHistory.slice(0, viewPly);
    reviewData = null;
  }

  const curr = gameHistory[viewPly];
  const next = applyMoveToSnapshot(curr, move);
  moveHistory.push(move);
  gameHistory.push(next);
  viewPly = moveHistory.length;
  latestEngineHint = null;

  renderAll();
  triggerPositionAnalysis(next, !isAiMove);
}

// 엔진 분석 요청
function triggerPositionAnalysis(snap, allowAutoAiPlay) {
  if (!engineWorker) {
    document.getElementById('pv-text').textContent =
      '로컬 file:// 환경에서는 브라우저 보안 정책으로 Web Worker가 제한될 수 있습니다. GitHub Pages 또는 로컬 웹서버로 실행해주세요.';
    return;
  }

  const mode = document.getElementById('mode-select').value;
  const targetDepth = parseInt(document.getElementById('depth-select').value, 10);

  const isAiTurn =
    !isGameOver(snap) &&
    allowAutoAiPlay &&
    viewPly === moveHistory.length &&
    ((mode === 'pve-white' && snap.turn === 1) || (mode === 'pve-black' && snap.turn === 0));

  analysisRequestId++;
  isEngineBusy = true;

  if (isAiTurn) {
    document.getElementById('status-text').textContent = `AI가 ${targetDepth}수 깊이 이상으로 수읽기 중...`;
  }

  engineWorker.postMessage({
    type: 'ANALYZE_POSITION',
    requestId: analysisRequestId,
    snapshot: snap,
    targetDepth,
    autoPlay: isAiTurn
  });
}

if (engineWorker) {
  engineWorker.onmessage = function (e) {
    const msg = e.data;

    if (msg.type === 'SEARCH_PROGRESS' || msg.type === 'ANALYZE_DONE') {
      if (msg.type === 'ANALYZE_DONE' && msg.requestId !== analysisRequestId) return;

      updateEnginePanel(msg);
      latestEngineHint = msg.bestMove;
      renderBoard();

      if (msg.type === 'ANALYZE_DONE') {
        isEngineBusy = false;
        if (msg.autoPlay && msg.bestMove && !isGameOver(gameHistory[viewPly])) {
          executeMove(msg.bestMove, true);
        }
      }
    } else if (msg.type === 'REVIEW_PROGRESS') {
      document.getElementById('review-progress').textContent =
        `분석 진행 중 (${msg.current} / ${msg.total})`;
    } else if (msg.type === 'REVIEW_DONE') {
      isEngineBusy = false;
      reviewData = msg;
      document.getElementById('review-progress').textContent = '정밀 분석 완료';
      updateReviewSummary(msg);
      renderMoveList();
      renderWinRateChart();
      showMoveDetail(viewPly);
    }
  };
}

function updateEnginePanel(data) {
  const score = data.evalScore;
  const winW = data.winRateWhite;
  const winB = 100 - winW;

  const scoreStr =
    score >= 90 ? '백 승' :
    score <= -90 ? '흑 승' :
    (score >= 0 ? `+${score.toFixed(2)}` : score.toFixed(2));

  document.getElementById('engine-depth-badge').textContent =
    `Depth ${data.depth} / ${data.targetDepth || data.depth}`;
  document.getElementById('metric-eval').textContent = scoreStr;
  document.getElementById('metric-win-white').textContent = `${winW.toFixed(1)}%`;
  document.getElementById('metric-win-black').textContent = `${winB.toFixed(1)}%`;
  document.getElementById('metric-best-move').textContent = data.bestMoveNotation || '-';
  document.getElementById('pv-text').textContent =
    data.pv && data.pv.length ? data.pv.join(' → ') : '-';
  document.getElementById('nodes-text').textContent =
    `탐색 노드: ${(data.nodes || 0).toLocaleString()}`;
  document.getElementById('nps-text').textContent =
    `속도: ${Math.round((data.nps || 0) / 1000).toLocaleString()} kN/s`;

  // 스톡피쉬 스타일 세로 승률 바 업데이트
  document.getElementById('eval-bar-black').style.height = `${winB.toFixed(1)}%`;
  document.getElementById('eval-bar-white').style.height = `${winW.toFixed(1)}%`;
  document.getElementById('eval-top-text').textContent = winB >= 50 ? `${winB.toFixed(0)}%` : '';
  document.getElementById('eval-bottom-text').textContent =
    winW >= 50 ? `${scoreStr}` : `${winW.toFixed(0)}%`;
}

// 9x9 보드 렌더링 (17x17 그리드: 9칸 + 8벽홈)
function renderBoard() {
  const boardEl = document.getElementById('quoridor-board');
  boardEl.innerHTML = '';

  const snap = gameHistory[viewPly];
  const { blocked, wallGrid } = buildBoardArrays(snap);
  const legalDests = getLegalPawnDestinationsUI(snap);
  const showHint = document.getElementById('chk-show-hint').checked;

  // 현재 복기 중인 수의 추천 수 또는 실시간 엔진 최선수
  let hintMove = latestEngineHint;
  if (reviewData && viewPly > 0 && reviewData.results[viewPly - 1]) {
    hintMove = reviewData.results[viewPly - 1].bestMove;
  }

  for (let gr = 0; gr < 17; gr++) {
    for (let gc = 0; gc < 17; gc++) {
      const isCellR = gr % 2 === 0;
      const isCellC = gc % 2 === 0;

      if (isCellR && isCellC) {
        const r = gr / 2;
        const c = gc / 2;
        const sq = r * 9 + c;
        const cell = document.createElement('div');
        cell.className = 'board-cell';
        if (r === 0) cell.classList.add('goal-white');
        if (r === 8) cell.classList.add('goal-black');

        if (legalDests.includes(sq)) {
          cell.classList.add('legal-move');
          cell.onclick = () => {
            const from = snap.turn === 0 ? snap.p0 : snap.p1;
            executeMove({ kind: 'P', from, to: sq });
          };
        }

        if (showHint && hintMove && hintMove.kind === 'P' && hintMove.to === sq) {
          cell.classList.add('best-hint');
        }

        if (r === 8 || c === 0) {
          const lbl = document.createElement('span');
          lbl.className = 'coord-label';
          lbl.textContent = (r === 8 ? FILES[c] : '') + (c === 0 ? (9 - r) : '');
          cell.appendChild(lbl);
        }

        if (snap.p0 === sq) {
          const pawn = document.createElement('div');
          pawn.className = 'pawn white';
          cell.appendChild(pawn);
        } else if (snap.p1 === sq) {
          const pawn = document.createElement('div');
          pawn.className = 'pawn black';
          cell.appendChild(pawn);
        }

        boardEl.appendChild(cell);
      } else {
        const slot = document.createElement('div');
        slot.className = 'wall-slot';
        slot.dataset.gr = gr;
        slot.dataset.gc = gc;

        // 이미 설치된 벽 표시
        if (isPlacedWallSlot(wallGrid, gr, gc)) {
          slot.classList.add('placed');
        }

        // 엔진 추천 벽 표시
        if (showHint && hintMove && hintMove.kind === 'W' && isTargetWallSlot(hintMove, gr, gc)) {
          slot.classList.add('best-wall-hint');
        }

        // 벽 설치 인터랙션 매핑
        const target = mapGridToWallCoord(gr, gc, wallOrientation);
        if (target && !isGameOver(snap)) {
          slot.classList.add('interactive');
          slot.onmouseenter = () => previewWall(target.type, target.wr, target.wc, snap);
          slot.onmouseleave = clearWallPreview;
          slot.onclick = () => {
            if (isWallPlacementLegalUI(snap, target.type, target.wr, target.wc)) {
              executeMove({ kind: 'W', type: target.type, wr: target.wr, wc: target.wc });
            }
          };
        }

        boardEl.appendChild(slot);
      }
    }
  }

  // 상태 표시줄 및 남은 벽/최단거리 업데이트
  const d0 = shortestPathDistUI(snap.p0, 0, blocked);
  const d1 = shortestPathDistUI(snap.p1, 8, blocked);
  document.getElementById('white-walls').textContent = snap.w0;
  document.getElementById('black-walls').textContent = snap.w1;
  document.getElementById('white-dist').textContent = `(최단 ${d0}수)`;
  document.getElementById('black-dist').textContent = `(최단 ${d1}수)`;

  const statusEl = document.getElementById('status-text');
  if (((snap.p0 / 9) | 0) === 0) {
    statusEl.textContent = '대국 종료: 백(White) 승리!';
  } else if (((snap.p1 / 9) | 0) === 8) {
    statusEl.textContent = '대국 종료: 흑(Black) 승리!';
  } else {
    statusEl.textContent = snap.turn === 0 ? '백(White) 차례입니다.' : '흑(Black) 차례입니다.';
  }
}

function isPlacedWallSlot(wallGrid, gr, gc) {
  if (gr % 2 === 1 && gc % 2 === 0) {
    const wr = (gr - 1) / 2;
    const c = gc / 2;
    if (c < 8 && wallGrid[wr * 8 + c] === 1) return true;
    if (c > 0 && wallGrid[wr * 8 + (c - 1)] === 1) return true;
  } else if (gr % 2 === 0 && gc % 2 === 1) {
    const r = gr / 2;
    const wc = (gc - 1) / 2;
    if (r < 8 && wallGrid[r * 8 + wc] === 2) return true;
    if (r > 0 && wallGrid[(r - 1) * 8 + wc] === 2) return true;
  } else if (gr % 2 === 1 && gc % 2 === 1) {
    const wr = (gr - 1) / 2;
    const wc = (gc - 1) / 2;
    if (wallGrid[wr * 8 + wc] !== 0) return true;
  }
  return false;
}

function isTargetWallSlot(move, gr, gc) {
  if (move.type === 'H') {
    const targetGr = move.wr * 2 + 1;
    const startGc = move.wc * 2;
    return gr === targetGr && (gc === startGc || gc === startGc + 1 || gc === startGc + 2);
  } else {
    const targetGc = move.wc * 2 + 1;
    const startGr = move.wr * 2;
    return gc === targetGc && (gr === startGr || gr === startGr + 1 || gr === startGr + 2);
  }
}

function mapGridToWallCoord(gr, gc, orientation) {
  if (orientation === 'H' && gr % 2 === 1) {
    const wr = (gr - 1) / 2;
    const wc = Math.min(7, Math.floor(gc / 2));
    return { type: 'H', wr, wc };
  }
  if (orientation === 'V' && gc % 2 === 1) {
    const wc = (gc - 1) / 2;
    const wr = Math.min(7, Math.floor(gr / 2));
    return { type: 'V', wr, wc };
  }
  return null;
}

function previewWall(type, wr, wc, snap) {
  clearWallPreview();
  const legal = isWallPlacementLegalUI(snap, type, wr, wc);
  const cls = legal ? 'preview-ok' : 'preview-bad';
  const slots = document.querySelectorAll('.wall-slot');
  slots.forEach((el) => {
    const gr = parseInt(el.dataset.gr, 10);
    const gc = parseInt(el.dataset.gc, 10);
    if (isTargetWallSlot({ type, wr, wc }, gr, gc)) {
      el.classList.add(cls);
    }
  });
}

function clearWallPreview() {
  document.querySelectorAll('.wall-slot').forEach((el) => {
    el.classList.remove('preview-ok', 'preview-bad');
  });
}

// 기보 리스트 렌더링
function renderMoveList() {
  const listEl = document.getElementById('move-list');
  listEl.innerHTML = '';

  for (let i = 0; i < moveHistory.length; i += 2) {
    const row = document.createElement('div');
    row.className = 'move-row';

    const num = document.createElement('span');
    num.className = 'move-num';
    num.textContent = `${i / 2 + 1}.`;
    row.appendChild(num);

    row.appendChild(createMoveCell(i));
    if (i + 1 < moveHistory.length) {
      row.appendChild(createMoveCell(i + 1));
    } else {
      row.appendChild(document.createElement('span'));
    }

    listEl.appendChild(row);
  }
  listEl.scrollTop = listEl.scrollHeight;
}

function createMoveCell(moveIdx) {
  const ply = moveIdx + 1;
  const item = document.createElement('div');
  item.className = 'move-item' + (viewPly === ply ? ' active' : '');

  const txt = document.createElement('span');
  txt.textContent = moveToNotation(moveHistory[moveIdx]);
  item.appendChild(txt);

  if (reviewData && reviewData.results[moveIdx]) {
    const r = reviewData.results[moveIdx];
    const badge = document.createElement('span');
    badge.className = `grade-badge grade-${r.grade.code}`;
    badge.textContent = `${r.grade.symbol} ${r.grade.label}`;
    item.appendChild(badge);
  }

  item.onclick = () => jumpToPly(ply);
  return item;
}

function jumpToPly(ply) {
  viewPly = Math.max(0, Math.min(moveHistory.length, ply));
  renderAll();
  showMoveDetail(viewPly);
  if (!reviewData) {
    triggerPositionAnalysis(gameHistory[viewPly], false);
  } else {
    // 복기 데이터가 있으면 해당 턴의 평가치를 바로 표시
    if (viewPly === 0) {
      updateEnginePanel({
        depth: document.getElementById('depth-select').value,
        evalScore: 0.35,
        winRateWhite: reviewData.initialWinRateWhite,
        bestMoveNotation: reviewData.results[0]?.bestMoveNotation || '-',
        pv: [],
        nodes: 0,
        nps: 0
      });
    } else {
      const r = reviewData.results[viewPly - 1];
      updateEnginePanel({
        depth: document.getElementById('depth-select').value,
        evalScore: r.evalAfter,
        winRateWhite: r.winRateWhiteAfter,
        bestMoveNotation: r.bestMoveNotation,
        pv: [],
        nodes: 0,
        nps: 0
      });
    }
  }
}

function updateReviewSummary(data) {
  const counts = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  for (const r of data.results) {
    counts[r.grade.code]++;
  }
  document.getElementById('cnt-best').textContent = counts.best;
  document.getElementById('cnt-good').textContent = counts.good;
  document.getElementById('cnt-inaccuracy').textContent = counts.inaccuracy;
  document.getElementById('cnt-mistake').textContent = counts.mistake;
  document.getElementById('cnt-blunder').textContent = counts.blunder;
}

function showMoveDetail(ply) {
  const box = document.getElementById('move-detail-box');
  if (!reviewData || ply === 0 || !reviewData.results[ply - 1]) {
    box.innerHTML =
      '기보의 각 수를 클릭하거나 <strong>[전체 대국 정밀 분석]</strong>을 누르면 수별 승률 변화와 최선수를 확인할 수 있습니다.';
    return;
  }
  const r = reviewData.results[ply - 1];
  const side = r.mover === 0 ? '백(White)' : '흑(Black)';
  box.innerHTML = `
    <strong>${r.ply}수째 (${side}): ${r.notation}</strong> →
    <span class="grade-badge grade-${r.grade.code}">${r.grade.symbol} ${r.grade.label}</span><br/>
    엔진 최선수: <strong>${r.bestMoveNotation}</strong> |
    승률 손실: <strong>-${r.winLoss}%</strong> |
    수 이후 백 승률: <strong>${r.winRateWhiteAfter.toFixed(1)}%</strong>
  `;
}

// SVG 승률 추이 차트 렌더링
function renderWinRateChart() {
  const lineEl = document.getElementById('chart-line');
  const areaEl = document.getElementById('chart-area');
  const cursorEl = document.getElementById('chart-cursor');

  if (!reviewData || reviewData.results.length === 0) {
    lineEl.setAttribute('points', '');
    areaEl.setAttribute('points', '0,55 400,55');
    cursorEl.setAttribute('cx', '-10');
    return;
  }

  const series = [reviewData.initialWinRateWhite, ...reviewData.results.map((r) => r.winRateWhiteAfter)];
  const n = series.length;
  const pts = series.map((wr, idx) => {
    const x = n === 1 ? 0 : (idx / (n - 1)) * 400;
    const y = 110 - (wr / 100) * 110;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  lineEl.setAttribute('points', pts.join(' '));
  areaEl.setAttribute('points', `0,110 ${pts.join(' ')} 400,110`);

  const curIdx = Math.min(viewPly, n - 1);
  const cx = n === 1 ? 0 : (curIdx / (n - 1)) * 400;
  const cy = 110 - (series[curIdx] / 100) * 110;
  cursorEl.setAttribute('cx', cx.toFixed(1));
  cursorEl.setAttribute('cy', cy.toFixed(1));
}

function renderAll() {
  renderBoard();
  renderMoveList();
  renderWinRateChart();
}

// 버튼 및 키보드 이벤트 바인딩
function startNewGame() {
  analysisRequestId++;
  gameHistory = [createInitialSnapshot()];
  moveHistory = [];
  viewPly = 0;
  reviewData = null;
  latestEngineHint = null;
  document.getElementById('review-progress').textContent = '대기 중';
  ['cnt-best', 'cnt-good', 'cnt-inaccuracy', 'cnt-mistake', 'cnt-blunder'].forEach((id) => {
    document.getElementById(id).textContent = '0';
  });
  showMoveDetail(0);
  renderAll();

  const mode = document.getElementById('mode-select').value;
  if (mode === 'pve-black') {
    // 플레이어가 흑이면 백(AI)이 먼저 1수 착수
    triggerPositionAnalysis(gameHistory[0], true);
  } else {
    triggerPositionAnalysis(gameHistory[0], false);
  }
}

document.getElementById('btn-new-game').onclick = startNewGame;
document.getElementById('mode-select').onchange = startNewGame;

document.getElementById('btn-undo').onclick = () => {
  if (viewPly === 0) return;
  const mode = document.getElementById('mode-select').value;
  const stepBack = mode.startsWith('pve') && viewPly >= 2 ? 2 : 1;
  viewPly = Math.max(0, viewPly - stepBack);
  gameHistory = gameHistory.slice(0, viewPly + 1);
  moveHistory = moveHistory.slice(0, viewPly);
  reviewData = null;
  latestEngineHint = null;
  renderAll();
  triggerPositionAnalysis(gameHistory[viewPly], false);
};

document.getElementById('btn-wall-dir').onclick = toggleWallDirection;
function toggleWallDirection() {
  wallOrientation = wallOrientation === 'H' ? 'V' : 'H';
  document.getElementById('wall-dir-label').textContent =
    wallOrientation === 'H' ? '가로 (H)' : '세로 (V)';
  renderBoard();
}

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
  if (e.key === 'r' || e.key === 'R') toggleWallDirection();
  if (e.key === 'ArrowLeft') jumpToPly(viewPly - 1);
  if (e.key === 'ArrowRight') jumpToPly(viewPly + 1);
});

document.getElementById('chk-show-hint').onchange = renderBoard;

document.getElementById('btn-analyze-game').onclick = () => {
  if (!engineWorker || moveHistory.length === 0) {
    alert('분석할 대국 기보가 없습니다. 먼저 몇 수를 두거나 기보를 불러오세요.');
    return;
  }
  const targetDepth = parseInt(document.getElementById('depth-select').value, 10);
  document.getElementById('review-progress').textContent = '전체 기보 분석 시작...';
  engineWorker.postMessage({
    type: 'ANALYZE_FULL_GAME',
    snapshots: gameHistory,
    moves: moveHistory,
    targetDepth
  });
};

// 차트 클릭 시 해당 턴으로 점프
document.getElementById('winrate-chart').onclick = (e) => {
  if (!reviewData || reviewData.results.length === 0) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = (e.clientX - rect.left) / rect.width;
  const targetPly = Math.round(ratio * reviewData.results.length);
  jumpToPly(targetPly);
};

// 기보 복사 및 불러오기
document.getElementById('btn-export-pgn').onclick = () => {
  const text = moveHistory.map(moveToNotation).join(' ');
  navigator.clipboard?.writeText(text);
  alert(text ? `기보가 클립보드에 복사되었습니다:
${text}` : '복사할 기보가 없습니다.');
};

document.getElementById('btn-import-pgn').onclick = () => {
  document.getElementById('import-modal').classList.remove('hidden');
};

document.getElementById('btn-cancel-import').onclick = () => {
  document.getElementById('import-modal').classList.add('hidden');
};

document.getElementById('btn-confirm-import').onclick = () => {
  const raw = document.getElementById('import-textarea').value.trim();
  const tokens = raw.split(/\s+/).filter(Boolean);
  const snaps = [createInitialSnapshot()];
  const moves = [];

  for (const tok of tokens) {
    const curr = snaps[snaps.length - 1];
    const mv = parseNotation(tok, curr);
    if (!mv) {
      alert(`잘못되었거나 규칙에 어긋나는 수입니다: "${tok}"`);
      return;
    }
    moves.push(mv);
    snaps.push(applyMoveToSnapshot(curr, mv));
  }

  gameHistory = snaps;
  moveHistory = moves;
  viewPly = moves.length;
  reviewData = null;
  document.getElementById('import-modal').classList.add('hidden');
  renderAll();
  if (moves.length > 0) {
    document.getElementById('btn-analyze-game').click();
  }
};

// 앱 시작
startNewGame();
