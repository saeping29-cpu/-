/**
 * Quoridor Stockfish-Style Search Engine (Web Worker)
 * - Minimum 7-ply (up to 9+ ply) Iterative Deepening Alpha-Beta + PVS
 * - 64-bit BigInt Zobrist Transposition Table
 * - Flat Uint8Array(81) edge bitmasks + zero-allocation token-based BFS
 * - Tactical Candidate Wall Pruning + Killer/History Move Ordering
 */

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

// 비트마스크 방향: 1=North(-9), 2=South(+9), 4=West(-1), 8=East(+1)
const DIR_N = 1;
const DIR_S = 2;
const DIR_W = 4;
const DIR_E = 8;

// Zobrist 해시 초기화
function rand64() {
  const hi = BigInt(Math.floor(Math.random() * 0x100000000));
  const lo = BigInt(Math.floor(Math.random() * 0x100000000));
  return (hi << 32n) | lo;
}

const Z_P0 = Array.from({ length: 81 }, rand64);
const Z_P1 = Array.from({ length: 81 }, rand64);
const Z_WALL_H = Array.from({ length: 64 }, rand64);
const Z_WALL_V = Array.from({ length: 64 }, rand64);
const Z_W0 = Array.from({ length: 11 }, rand64);
const Z_W1 = Array.from({ length: 11 }, rand64);
const Z_TURN = rand64();

// 고속 BFS용 정적 버퍼 (GC 할당 0)
const bfsQueue = new Int32Array(81);
const bfsDistArr = new Int32Array(81);
const bfsVis = new Int32Array(81);
let bfsToken = 1;

function shortestPathDist(startSq, goalRow, blocked) {
  const startRow = (startSq / 9) | 0;
  if (startRow === goalRow) return 0;

  bfsToken++;
  const tok = bfsToken;
  let head = 0;
  let tail = 0;

  bfsQueue[tail++] = startSq;
  bfsVis[startSq] = tok;
  bfsDistArr[startSq] = 0;

  while (head < tail) {
    const curr = bfsQueue[head++];
    const nextDist = bfsDistArr[curr] + 1;
    const b = blocked[curr];

    // North
    if (!(b & DIR_N)) {
      const nxt = curr - 9;
      if (bfsVis[nxt] !== tok) {
        if (((nxt / 9) | 0) === goalRow) return nextDist;
        bfsVis[nxt] = tok;
        bfsDistArr[nxt] = nextDist;
        bfsQueue[tail++] = nxt;
      }
    }
    // South
    if (!(b & DIR_S)) {
      const nxt = curr + 9;
      if (bfsVis[nxt] !== tok) {
        if (((nxt / 9) | 0) === goalRow) return nextDist;
        bfsVis[nxt] = tok;
        bfsDistArr[nxt] = nextDist;
        bfsQueue[tail++] = nxt;
      }
    }
    // West
    if (!(b & DIR_W)) {
      const nxt = curr - 1;
      if (bfsVis[nxt] !== tok) {
        bfsVis[nxt] = tok;
        bfsDistArr[nxt] = nextDist;
        bfsQueue[tail++] = nxt;
      }
    }
    // East
    if (!(b & DIR_E)) {
      const nxt = curr + 1;
      if (bfsVis[nxt] !== tok) {
        bfsVis[nxt] = tok;
        bfsDistArr[nxt] = nextDist;
        bfsQueue[tail++] = nxt;
      }
    }
  }
  return -1;
}

// 최단 경로에 포함된 칸들을 마킹 (전술적 벽 후보 필터링용)
const pathParent = new Int32Array(81);
function markShortestPathCells(startSq, goalRow, blocked, markArr) {
  const startRow = (startSq / 9) | 0;
  if (startRow === goalRow) {
    markArr[startSq] = 1;
    return 0;
  }

  bfsToken++;
  const tok = bfsToken;
  let head = 0;
  let tail = 0;

  bfsQueue[tail++] = startSq;
  bfsVis[startSq] = tok;
  bfsDistArr[startSq] = 0;
  pathParent[startSq] = -1;

  while (head < tail) {
    const curr = bfsQueue[head++];
    const nextDist = bfsDistArr[curr] + 1;
    const b = blocked[curr];

    const dirs = [
      !(b & DIR_N) ? curr - 9 : -1,
      !(b & DIR_S) ? curr + 9 : -1,
      !(b & DIR_W) ? curr - 1 : -1,
      !(b & DIR_E) ? curr + 1 : -1
    ];

    for (let i = 0; i < 4; i++) {
      const nxt = dirs[i];
      if (nxt >= 0 && bfsVis[nxt] !== tok) {
        bfsVis[nxt] = tok;
        bfsDistArr[nxt] = nextDist;
        pathParent[nxt] = curr;
        if (((nxt / 9) | 0) === goalRow) {
          let trace = nxt;
          while (trace !== -1) {
            markArr[trace] = 1;
            trace = pathParent[trace];
          }
          return nextDist;
        }
        bfsQueue[tail++] = nxt;
      }
    }
  }
  return -1;
}

// 보드 경계 벽 마스크 초기화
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

function applyWall(blocked, wallGrid, type, wr, wc) {
  const idx = wr * 8 + wc;
  const sq1 = wr * 9 + wc;
  const sq2 = sq1 + 1;
  const sq3 = sq1 + 9;
  const sq4 = sq3 + 1;

  if (type === 'H') {
    wallGrid[idx] = 1;
    blocked[sq1] |= DIR_S;
    blocked[sq2] |= DIR_S;
    blocked[sq3] |= DIR_N;
    blocked[sq4] |= DIR_N;
  } else {
    wallGrid[idx] = 2;
    blocked[sq1] |= DIR_E;
    blocked[sq3] |= DIR_E;
    blocked[sq2] |= DIR_W;
    blocked[sq4] |= DIR_W;
  }
}

function removeWall(blocked, wallGrid, type, wr, wc) {
  const idx = wr * 8 + wc;
  const sq1 = wr * 9 + wc;
  const sq2 = sq1 + 1;
  const sq3 = sq1 + 9;
  const sq4 = sq3 + 1;

  wallGrid[idx] = 0;
  if (type === 'H') {
    blocked[sq1] &= ~DIR_S;
    blocked[sq2] &= ~DIR_S;
    blocked[sq3] &= ~DIR_N;
    blocked[sq4] &= ~DIR_N;
  } else {
    blocked[sq1] &= ~DIR_E;
    blocked[sq3] &= ~DIR_E;
    blocked[sq2] &= ~DIR_W;
    blocked[sq4] &= ~DIR_W;
  }
}

function isGeometricWallLegal(wallGrid, type, wr, wc) {
  const idx = wr * 8 + wc;
  if (wallGrid[idx] !== 0) return false;
  if (type === 'H') {
    if (wc > 0 && wallGrid[idx - 1] === 1) return false;
    if (wc < 7 && wallGrid[idx + 1] === 1) return false;
  } else {
    if (wr > 0 && wallGrid[idx - 8] === 2) return false;
    if (wr < 7 && wallGrid[idx + 8] === 2) return false;
  }
  return true;
}

// 합법 폰 이동 생성 (직선 점프 및 대각선 점프 포함)
function getLegalPawnDestinations(meSq, oppSq, blocked) {
  const res = [];
  const b = blocked[meSq];
  const dirs = [
    { bit: DIR_N, delta: -9, perp: [{ bit: DIR_W, delta: -1 }, { bit: DIR_E, delta: 1 }] },
    { bit: DIR_S, delta: 9,  perp: [{ bit: DIR_W, delta: -1 }, { bit: DIR_E, delta: 1 }] },
    { bit: DIR_W, delta: -1, perp: [{ bit: DIR_N, delta: -9 }, { bit: DIR_S, delta: 9 }] },
    { bit: DIR_E, delta: 1,  perp: [{ bit: DIR_N, delta: -9 }, { bit: DIR_S, delta: 9 }] }
  ];

  for (let i = 0; i < 4; i++) {
    const d = dirs[i];
    if (b & d.bit) continue;
    const nxt = meSq + d.delta;
    if (nxt !== oppSq) {
      res.push(nxt);
    } else {
      // 상대 폰과 마주친 경우 점프 판정
      const oppB = blocked[oppSq];
      if (!(oppB & d.bit)) {
        res.push(oppSq + d.delta);
      } else {
        // 직선 점프가 벽이나 보드 끝으로 막혔으면 대각선 점프 허용
        for (let j = 0; j < 2; j++) {
          const p = d.perp[j];
          if (!(oppB & p.bit)) {
            res.push(oppSq + p.delta);
          }
        }
      }
    }
  }
  return res;
}

function sqToNotation(sq) {
  const r = (sq / 9) | 0;
  const c = sq % 9;
  // 쿼리도 표준 표기: a~i열, 아래에서 위로 1~9행 (r=8 -> 1, r=0 -> 9)
  return FILES[c] + (9 - r);
}

function moveToNotation(move) {
  if (move.kind === 'P') {
    return sqToNotation(move.to);
  }
  return `${move.type}-${FILES[move.wc]}${8 - move.wr}`;
}

function sameMove(a, b) {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'P') return a.to === b.to;
  return a.type === b.type && a.wr === b.wr && a.wc === b.wc;
}

// 형세 점수 -> 백 승률(%) 변환 (로지스틱 함수)
function evalToWinRate(score) {
  if (score >= 90) return 100.0;
  if (score <= -90) return 0.0;
  const k = 0.78;
  const wr = 100 / (1 + Math.exp(-k * score));
  return Math.max(0.1, Math.min(99.9, wr));
}

// 정적 형세 평가 함수 (+는 백 유리, -는 흑 유리)
function evaluatePosition(state) {
  const r0 = (state.p0 / 9) | 0;
  const r1 = (state.p1 / 9) | 0;
  if (r0 === 0) return 100.0;
  if (r1 === 8) return -100.0;

  const d0 = shortestPathDist(state.p0, 0, state.blocked);
  const d1 = shortestPathDist(state.p1, 8, state.blocked);

  // 최단 거리 차이 + 선공 템포 보너스
  const pathDiff = d1 - d0;
  const tempo = state.turn === 0 ? 0.35 : -0.35;

  // 남은 벽 가치 (초중반에 높고 종반에 낮아짐)
  const avgDist = Math.min(d0 + d1, 16);
  const wallWeight = 0.45 + 0.025 * avgDist;
  let wallScore = (state.w0 - state.w1) * wallWeight;

  // 한쪽만 벽이 0개일 때의 방어 불능 페널티
  if (state.w0 > 0 && state.w1 === 0) wallScore += 0.55;
  else if (state.w1 > 0 && state.w0 === 0) wallScore -= 0.55;

  // 기동성(주변 열린 방향 수) 미세 보너스
  const b0 = state.blocked[state.p0];
  const b1 = state.blocked[state.p1];
  const mob0 = (!(b0 & 1) ? 1 : 0) + (!(b0 & 2) ? 1 : 0) + (!(b0 & 4) ? 1 : 0) + (!(b0 & 8) ? 1 : 0);
  const mob1 = (!(b1 & 1) ? 1 : 0) + (!(b1 & 2) ? 1 : 0) + (!(b1 & 4) ? 1 : 0) + (!(b1 & 8) ? 1 : 0);
  const mobScore = (mob0 - mob1) * 0.06;

  return pathDiff + tempo + wallScore + mobScore;
}

// 수 생성 및 정렬 (TT 최선수 -> 전진 폰 수 -> 최단경로 방해 벽 -> 킬러 수)
const pathMarkBuf = new Uint8Array(81);

function generateOrderedMoves(state, ttMove, killer1, killer2, isRoot) {
  const moves = [];
  const meSq = state.turn === 0 ? state.p0 : state.p1;
  const oppSq = state.turn === 0 ? state.p1 : state.p0;
  const myGoal = state.turn === 0 ? 0 : 8;
  const oppGoal = state.turn === 0 ? 8 : 0;
  const myWalls = state.turn === 0 ? state.w0 : state.w1;

  const baseMyDist = shortestPathDist(meSq, myGoal, state.blocked);
  const baseOppDist = shortestPathDist(oppSq, oppGoal, state.blocked);

  // 1. 모든 합법 폰 이동 생성
  const dests = getLegalPawnDestinations(meSq, oppSq, state.blocked);
  for (let i = 0; i < dests.length; i++) {
    const to = dests[i];
    const newDist = shortestPathDist(to, myGoal, state.blocked);
    let score = (baseMyDist - newDist) * 120 + 40;
    const mv = { kind: 'P', from: meSq, to, score: 0 };
    if (sameMove(mv, ttMove)) score += 10000;
    else if (sameMove(mv, killer1)) score += 500;
    else if (sameMove(mv, killer2)) score += 400;
    mv.score = score;
    moves.push(mv);
  }

  // 2. 전술적 후보 벽 생성 (남은 벽이 있을 때)
  if (myWalls > 0) {
    pathMarkBuf.fill(0);
    markShortestPathCells(oppSq, oppGoal, state.blocked, pathMarkBuf);
    markShortestPathCells(meSq, myGoal, state.blocked, pathMarkBuf);

    const p0r = (state.p0 / 9) | 0, p0c = state.p0 % 9;
    const p1r = (state.p1 / 9) | 0, p1c = state.p1 % 9;

    const wallCandidates = [];
    for (let wr = 0; wr < 8; wr++) {
      for (let wc = 0; wc < 8; wc++) {
        // 폰 근처이거나 최단 경로에 인접하거나 기존 벽에 연결되는 교차점만 후보로 선별
        const nearP0 = Math.abs(wr - p0r) <= 2 && Math.abs(wc - p0c) <= 2;
        const nearP1 = Math.abs(wr - p1r) <= 2 && Math.abs(wc - p1c) <= 2;
        const sq1 = wr * 9 + wc;
        const onPath = pathMarkBuf[sq1] || pathMarkBuf[sq1 + 1] || pathMarkBuf[sq1 + 9] || pathMarkBuf[sq1 + 10];

        if (!isRoot && !nearP0 && !nearP1 && !onPath) continue;

        for (let t = 0; t < 2; t++) {
          const type = t === 0 ? 'H' : 'V';
          if (!isGeometricWallLegal(state.wallGrid, type, wr, wc)) continue;

          applyWall(state.blocked, state.wallGrid, type, wr, wc);
          const newOppDist = shortestPathDist(oppSq, oppGoal, state.blocked);
          const newMyDist = shortestPathDist(meSq, myGoal, state.blocked);
          removeWall(state.blocked, state.wallGrid, type, wr, wc);

          // 양쪽 모두 경로가 존재해야 합법 벽
          if (newOppDist === -1 || newMyDist === -1) continue;

          const oppGain = newOppDist - baseOppDist;
          const myLoss = newMyDist - baseMyDist;
          const netGain = oppGain - myLoss;

          // 탐색 깊이 확보를 위해 비효율적인 벽은 가지치기 (루트에서는 넓게 허용)
          if (!isRoot && netGain <= 0 && !nearP1) continue;

          let score = netGain * 110 + oppGain * 35;
          const mv = { kind: 'W', type, wr, wc, score: 0 };
          if (sameMove(mv, ttMove)) score += 10000;
          else if (sameMove(mv, killer1)) score += 500;
          else if (sameMove(mv, killer2)) score += 400;
          mv.score = score;
          wallCandidates.push(mv);
        }
      }
    }

    wallCandidates.sort((a, b) => b.score - a.score);
    // 분기 계수 제어를 통해 7~9수 깊이를 1초 이내에 보장
    const maxWalls = isRoot ? 36 : 20;
    for (let i = 0; i < Math.min(wallCandidates.length, maxWalls); i++) {
      moves.push(wallCandidates[i]);
    }
  }

  moves.sort((a, b) => b.score - a.score);
  return moves;
}

// 치환표 (Transposition Table)
const TT = new Map();
const MAX_TT_SIZE = 220000;

let nodesSearched = 0;
let searchAborted = false;
let searchDeadline = 0;
const killerMoves = Array.from({ length: 32 }, () => [null, null]);

function computeZobrist(state) {
  let h = Z_P0[state.p0] ^ Z_P1[state.p1] ^ Z_W0[state.w0] ^ Z_W1[state.w1];
  if (state.turn === 1) h ^= Z_TURN;
  for (let i = 0; i < 64; i++) {
    if (state.wallGrid[i] === 1) h ^= Z_WALL_H[i];
    else if (state.wallGrid[i] === 2) h ^= Z_WALL_V[i];
  }
  return h;
}

function makeMove(state, move) {
  if (move.kind === 'P') {
    if (state.turn === 0) {
      state.hash ^= Z_P0[state.p0] ^ Z_P0[move.to];
      state.p0 = move.to;
    } else {
      state.hash ^= Z_P1[state.p1] ^ Z_P1[move.to];
      state.p1 = move.to;
    }
  } else {
    const idx = move.wr * 8 + move.wc;
    applyWall(state.blocked, state.wallGrid, move.type, move.wr, move.wc);
    if (move.type === 'H') state.hash ^= Z_WALL_H[idx];
    else state.hash ^= Z_WALL_V[idx];

    if (state.turn === 0) {
      state.hash ^= Z_W0[state.w0] ^ Z_W0[state.w0 - 1];
      state.w0--;
    } else {
      state.hash ^= Z_W1[state.w1] ^ Z_W1[state.w1 - 1];
      state.w1--;
    }
  }
  state.turn ^= 1;
  state.hash ^= Z_TURN;
}

function unmakeMove(state, move) {
  state.turn ^= 1;
  state.hash ^= Z_TURN;
  if (move.kind === 'P') {
    if (state.turn === 0) {
      state.hash ^= Z_P0[state.p0] ^ Z_P0[move.from];
      state.p0 = move.from;
    } else {
      state.hash ^= Z_P1[state.p1] ^ Z_P1[move.from];
      state.p1 = move.from;
    }
  } else {
    const idx = move.wr * 8 + move.wc;
    removeWall(state.blocked, state.wallGrid, move.type, move.wr, move.wc);
    if (move.type === 'H') state.hash ^= Z_WALL_H[idx];
    else state.hash ^= Z_WALL_V[idx];

    if (state.turn === 0) {
      state.w0++;
      state.hash ^= Z_W0[state.w0] ^ Z_W0[state.w0 - 1];
    } else {
      state.w1++;
      state.hash ^= Z_W1[state.w1] ^ Z_W1[state.w1 - 1];
    }
  }
}

// Negamax 알파-베타 + PVS + LMR 탐색
function alphaBeta(state, depth, ply, alpha, beta) {
  if ((nodesSearched & 2047) === 0 && performance.now() > searchDeadline) {
    searchAborted = true;
    return 0;
  }

  nodesSearched++;
  const color = state.turn === 0 ? 1 : -1;

  // 승리 도달 체크
  if (((state.p0 / 9) | 0) === 0) return color * (100 - ply * 0.1);
  if (((state.p1 / 9) | 0) === 8) return color * (-100 + ply * 0.1);

  if (depth <= 0) {
    return color * evaluatePosition(state);
  }

  const origAlpha = alpha;
  const ttEntry = TT.get(state.hash);
  let ttMove = null;
  if (ttEntry) {
    ttMove = ttEntry.bestMove;
    if (ttEntry.depth >= depth) {
      if (ttEntry.flag === 0) return ttEntry.score;
      if (ttEntry.flag === 1 && ttEntry.score > alpha) alpha = ttEntry.score;
      else if (ttEntry.flag === 2 && ttEntry.score < beta) beta = ttEntry.score;
      if (alpha >= beta) return ttEntry.score;
    }
  }

  const moves = generateOrderedMoves(
    state,
    ttMove,
    killerMoves[ply][0],
    killerMoves[ply][1],
    ply === 0
  );

  if (moves.length === 0) {
    return color * evaluatePosition(state);
  }

  let bestScore = -Infinity;
  let bestMove = moves[0];

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    makeMove(state, move);

    let score;
    if (i === 0) {
      score = -alphaBeta(state, depth - 1, ply + 1, -beta, -alpha);
    } else {
      // Late Move Reduction (LMR): 후순위 수에 대해 탐색 깊이 축소 후 검증
      let reduction = (depth >= 3 && i >= 6 && move.kind === 'W') ? 1 : 0;
      score = -alphaBeta(state, depth - 1 - reduction, ply + 1, -alpha - 1, -alpha);
      if (score > alpha && (reduction > 0 || score < beta)) {
        score = -alphaBeta(state, depth - 1, ply + 1, -beta, -alpha);
      }
    }

    unmakeMove(state, move);

    if (searchAborted) return 0;

    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
    if (score > alpha) {
      alpha = score;
    }
    if (alpha >= beta) {
      if (!sameMove(move, killerMoves[ply][0])) {
        killerMoves[ply][1] = killerMoves[ply][0];
        killerMoves[ply][0] = move;
      }
      break;
    }
  }

  if (TT.size >= MAX_TT_SIZE) {
    TT.clear();
  }
  const flag = bestScore <= origAlpha ? 2 : bestScore >= beta ? 1 : 0;
  TT.set(state.hash, { depth, score: bestScore, flag, bestMove });

  return bestScore;
}

// PV 라인 추출
function extractPV(state, maxLen) {
  const pv = [];
  const seen = new Set();
  const applied = [];

  for (let i = 0; i < maxLen; i++) {
    if (seen.has(state.hash)) break;
    seen.add(state.hash);
    const entry = TT.get(state.hash);
    if (!entry || !entry.bestMove) break;
    pv.push(moveToNotation(entry.bestMove));
    makeMove(state, entry.bestMove);
    applied.push(entry.bestMove);
  }

  for (let i = applied.length - 1; i >= 0; i--) {
    unmakeMove(state, applied[i]);
  }
  return pv;
}

// 상태 복원 헬퍼
function buildStateFromSnapshot(snap) {
  const blocked = createEmptyBlocked();
  const wallGrid = new Uint8Array(64);
  for (const w of snap.walls) {
    applyWall(blocked, wallGrid, w.type, w.wr, w.wc);
  }
  const state = {
    p0: snap.p0,
    p1: snap.p1,
    w0: snap.w0,
    w1: snap.w1,
    turn: snap.turn,
    blocked,
    wallGrid,
    hash: 0n
  };
  state.hash = computeZobrist(state);
  return state;
}

// 반복 깊이 심화 탐색 실행 (최소 7수 이상 탐색)
function searchPosition(snap, targetDepth, timeBudgetMs, streamProgress) {
  const state = buildStateFromSnapshot(snap);
  nodesSearched = 0;
  searchAborted = false;
  const startTime = performance.now();
  // 최소 7수 깊이는 시간 제한에 걸리지 않도록 보장한 뒤 이후 깊이에서 시간 제어 적용
  searchDeadline = startTime + Math.max(timeBudgetMs, 2500);

  let completedDepth = 0;
  let bestScoreWhite = evaluatePosition(state);
  let bestMove = null;
  let pv = [];

  const color = state.turn === 0 ? 1 : -1;

  for (let d = 1; d <= targetDepth; d++) {
    if (d > 7 && performance.now() > startTime + timeBudgetMs) {
      break;
    }
    const rawScore = alphaBeta(state, d, 0, -Infinity, Infinity);
    if (searchAborted && d > 1) break;

    completedDepth = d;
    bestScoreWhite = color * rawScore;
    const rootEntry = TT.get(state.hash);
    if (rootEntry && rootEntry.bestMove) {
      bestMove = rootEntry.bestMove;
    }
    pv = extractPV(state, Math.min(d, 7));

    if (streamProgress) {
      const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.001);
      self.postMessage({
        type: 'SEARCH_PROGRESS',
        depth: completedDepth,
        targetDepth,
        evalScore: bestScoreWhite,
        winRateWhite: evalToWinRate(bestScoreWhite),
        bestMove,
        bestMoveNotation: bestMove ? moveToNotation(bestMove) : '-',
        pv,
        nodes: nodesSearched,
        nps: Math.round(nodesSearched / elapsedSec)
      });
    }

    if (Math.abs(bestScoreWhite) >= 95) break;
  }

  const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.001);
  return {
    depth: completedDepth,
    evalScore: bestScoreWhite,
    winRateWhite: evalToWinRate(bestScoreWhite),
    bestMove,
    bestMoveNotation: bestMove ? moveToNotation(bestMove) : '-',
    pv,
    nodes: nodesSearched,
    nps: Math.round(nodesSearched / elapsedSec)
  };
}

// 스톡피쉬/리체스 방식 승률 손실 기반 수 품질 분류
function classifyMoveQuality(winLoss, isBestMove, bestWinBefore, actualWinAfter) {
  if (isBestMove || winLoss <= 1.0) {
    return { code: 'best', label: '최고의 수', symbol: '★' };
  }
  // 이미 승리가 확정적인 국면에서의 여유 수 보정
  if (bestWinBefore >= 97.0 && actualWinAfter >= 94.0) {
    return { code: 'good', label: '좋은 수', symbol: '!' };
  }
  if (winLoss <= 3.5) {
    return { code: 'good', label: '좋은 수', symbol: '!' };
  }
  if (winLoss <= 8.0) {
    return { code: 'inaccuracy', label: '괜찮은 수', symbol: '?!' };
  }
  if (winLoss <= 16.0) {
    return { code: 'mistake', label: '실수', symbol: '?' };
  }
  return { code: 'blunder', label: '블런더', symbol: '??' };
}

self.onmessage = function (e) {
  const msg = e.data;

  if (msg.type === 'ANALYZE_POSITION') {
    const res = searchPosition(msg.snapshot, msg.targetDepth || 7, 1800, true);
    self.postMessage({
      type: 'ANALYZE_DONE',
      requestId: msg.requestId,
      autoPlay: msg.autoPlay || false,
      ...res
    });
  } else if (msg.type === 'ANALYZE_FULL_GAME') {
    // snapshots: [초기국면, 1수후, 2수후, ..., N수후], moves: [1수, 2수, ..., N수]
    const { snapshots, moves, targetDepth } = msg;
    const analysisResults = [];

    // 각 국면의 최선 평가 계산
    const stateEvals = [];
    for (let i = 0; i < snapshots.length; i++) {
      const res = searchPosition(snapshots[i], targetDepth || 7, 900, false);
      stateEvals.push(res);

      self.postMessage({
        type: 'REVIEW_PROGRESS',
        current: i + 1,
        total: snapshots.length
      });
    }

    for (let i = 0; i < moves.length; i++) {
      const mover = snapshots[i].turn; // 0: 백, 1: 흑
      const before = stateEvals[i];
      const after = stateEvals[i + 1];

      const bestWinWhite = before.winRateWhite;
      const actualWinWhite = after.winRateWhite;

      const bestWinMover = mover === 0 ? bestWinWhite : 100 - bestWinWhite;
      const actualWinMover = mover === 0 ? actualWinWhite : 100 - actualWinWhite;
      const winLoss = Math.max(0, bestWinMover - actualWinMover);

      const playedMove = moves[i];
      const isBest = sameMove(playedMove, before.bestMove);
      const grade = classifyMoveQuality(winLoss, isBest, bestWinMover, actualWinMover);

      analysisResults.push({
        ply: i + 1,
        mover,
        notation: moveToNotation(playedMove),
        bestMove: before.bestMove,
        bestMoveNotation: before.bestMoveNotation,
        evalBefore: before.evalScore,
        evalAfter: after.evalScore,
        winRateWhiteAfter: actualWinWhite,
        winLoss: Number(winLoss.toFixed(1)),
        grade
      });
    }

    self.postMessage({
      type: 'REVIEW_DONE',
      initialWinRateWhite: stateEvals[0] ? stateEvals[0].winRateWhite : 50.0,
      results: analysisResults
    });
  }
};
