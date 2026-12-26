// Rules, match state and packets. No DOM, no network.
// A square is a number: row * 10 + column. A placed piece is the list of its squares.

export const SIZE = 10;
const SQUARES = SIZE * SIZE;
export const SHIPS = 7; // the first pieces are the real ships
export const PIECES = [5, 4, 3, 3, 2, 2, 2, 'decoy', 'mine', 'mine', 'mine']; // a number is a ship of that length
export const NAMES = { 5: 'carrier', 4: 'battleship', 3: 'cruiser', 2: 'destroyer', decoy: 'decoy', mine: 'mine' };
export const POWERS = ['uav', 'torpedo', 'dive']; // each one works once per match and costs the turn

export const sizeOf = (kind) => ({ decoy: 3, mine: 1 })[kind] ?? kind;
export const squareName = (cell) => 'ABCDEFGHIJ'[Math.floor(cell / SIZE)] + (cell % SIZE + 1);

// Placement

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

// A piece that would stick out is moved back onto the board.
export function pieceAt(cell, size, vertical) {
  let row = Math.floor(cell / SIZE), col = cell % SIZE;
  if (vertical) row = Math.min(row, SIZE - size);
  else col = Math.min(col, SIZE - size);
  return Array.from({ length: size }, (_, i) => (row * SIZE + col) + i * (vertical ? SIZE : 1));
}

export const isVertical = (piece) => piece[1] - piece[0] === SIZE;
export const isFree = (pieces, piece) => !pieces.some((other) => other?.some((cell) => piece.includes(cell)));

export function randomFleet() {
  const pieces = [];
  while (pieces.length < PIECES.length) {
    const piece = pieceAt(Math.floor(Math.random() * SQUARES), sizeOf(PIECES[pieces.length]), Math.random() < 0.5);
    if (isFree(pieces, piece)) pieces.push(piece);
  }
  return pieces;
}

// Match. Player 0 is the host. `first` is the player who starts.
// A move is { type: 'shot', cell }, { type: 'uav', cell: the middle }, { type: 'torpedo', cell: its first square, vertical }
// or { type: 'dive' }. The other side answers each move with a reply:
// { marks: [[cell, 'miss' | 'hit' | 'mine']], sunk: null or the piece, decoy: whether that piece was the decoy }.

export const createMatch = (me, round = 0, first = 0) => ({
  me, round, first,
  ready: false,
  pieces: PIECES.map(() => null), // null: not placed yet
  moves: [[], []], // per player
  replies: [[], []], // replies[p] answers moves[p]
  horns: 0,
  foe: { ready: false, pieces: null, horns: 0 }, // pieces arrive when the match is over
});

// Everything about turns follows from the moves and replies, so both sides always agree.
export function replay({ first, moves, replies }) {
  const log = [], done = [0, 0], lost = [0, 0], skip = [false, false];
  let turn = first, left = 1;
  for (;;) {
    const i = done[turn]++;
    const move = moves[turn][i], reply = replies[turn][i];
    if (!move || !reply) return { log, turn, left, waiting: Boolean(move), lost, winner: null };
    log.push({ player: turn, move, reply });
    if (reply.sunk && !reply.decoy && ++lost[1 - turn] === SHIPS) return { log, turn, left, waiting: false, lost, winner: turn };
    const mine = move.type !== 'uav' && reply.marks.some(([, kind]) => kind === 'mine');
    if (move.type === 'shot' && !mine && --left > 0) continue;
    skip[turn] = mine;
    for (turn = 1 - turn; skip[turn]; turn = 1 - turn) skip[turn] = false;
    left = lost[turn] === SHIPS - 1 ? 2 : 1; // last stand
  }
}

export function phase(match) {
  if (!match.ready || !match.foe.ready) return 'place';
  return replay(match).winner === null ? 'fire' : 'over';
}

export function canAct(match) {
  if (phase(match) !== 'fire') return false;
  const { turn, waiting } = replay(match);
  return turn === match.me && !waiting;
}

export function setReady(match) {
  if (match.pieces.every(Boolean)) match.ready = true;
}

// The squares a player has already fired at. A UAV only looks.
export const firedBy = ({ moves, replies }, player) => new Set(
  replies[player].flatMap(({ marks }, i) => (moves[player][i].type === 'uav' ? [] : marks.map(([cell]) => cell))),
);

export function uavArea(cell) {
  const row = clamp(Math.floor(cell / SIZE), 1, SIZE - 2), col = clamp(cell % SIZE, 1, SIZE - 2);
  return [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => (row + y) * SIZE + col + x));
}

// A torpedo starts at the left or at the top.
export const torpedoLine = (cell, vertical) =>
  Array.from({ length: SIZE }, (_, i) => (vertical ? i * SIZE + cell % SIZE : Math.floor(cell / SIZE) * SIZE + i));

function isLegal(match, player, move) {
  if (POWERS.includes(move.type) && match.moves[player].some((m) => m.type === move.type)) return false;
  const fired = firedBy(match, player);
  if (move.type === 'shot') return !fired.has(move.cell);
  if (move.type === 'torpedo') return torpedoLine(move.cell, move.vertical).some((cell) => !fired.has(cell));
  return true;
}

export function act(match, move) {
  if (!canAct(match) || !isLegal(match, match.me, move)) return false;
  match.moves[match.me].push(move);
  return true;
}

// Where an undamaged ship can go: a map from each newly covered square to the ship's new place.
// Not onto a square that was fired at: nobody could hit it there again.
export function dives(match, index) {
  const ship = match.pieces[index], fired = firedBy(match, 1 - match.me), options = new Map();
  if (index >= SHIPS || ship.some((cell) => fired.has(cell))) return options;
  const others = match.pieces.toSpliced(index, 1);
  for (const [y, x] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const fits = ship.every((cell) => {
      const row = Math.floor(cell / SIZE) + y, col = cell % SIZE + x;
      return row >= 0 && row < SIZE && col >= 0 && col < SIZE && !fired.has(row * SIZE + col);
    });
    const moved = ship.map((cell) => cell + y * SIZE + x);
    if (!fits || !isFree(others, moved)) continue;
    for (const cell of moved) if (!ship.includes(cell)) options.set(cell, moved);
  }
  return options;
}

export function dive(match, index, cell) {
  const moved = dives(match, index).get(cell);
  if (!moved || !act(match, { type: 'dive' })) return false;
  match.pieces[index] = moved;
  return true;
}

// The answer to a move of the other player.
function answer(match, move) {
  const fired = firedBy(match, 1 - match.me);
  const pieceOn = (cell) => match.pieces.findIndex((piece) => piece.includes(cell));
  const look = (cell) => {
    const i = pieceOn(cell);
    return [cell, i < 0 ? 'miss' : PIECES[i] === 'mine' ? 'mine' : 'hit']; // the decoy looks like a ship
  };
  if (move.type === 'dive') return { marks: [], sunk: null, decoy: false };
  if (move.type === 'uav') return { marks: uavArea(move.cell).map(look), sunk: null, decoy: false };

  const path = move.type === 'shot' ? [move.cell] : torpedoLine(move.cell, move.vertical).filter((cell) => !fired.has(cell));
  const all = path.map(look);
  const stop = all.findIndex(([, kind]) => kind !== 'miss'); // a torpedo stops at the first thing in its way
  const marks = stop < 0 ? all : all.slice(0, stop + 1);
  const [last, kind] = marks.at(-1);
  const i = pieceOn(last);
  const sunk = kind === 'hit' && match.pieces[i].every((cell) => cell === last || fired.has(cell));
  return { marks, sunk: sunk ? match.pieces[i] : null, decoy: sunk && PIECES[i] === 'decoy' };
}

// Packets. Each one holds everything this side has to say.

export const outgoing = (match) => ({
  round: match.round,
  first: match.first,
  ready: match.ready,
  moves: match.moves[match.me],
  replies: match.replies[1 - match.me],
  pieces: phase(match) === 'over' ? match.pieces : null,
  horns: match.horns,
});

export function adopt(match, packet) {
  const { me } = match, them = 1 - me;
  if (packet.round !== match.round) {
    if (me === 0 || packet.round < match.round) return; // only the host starts a round
    Object.assign(match, createMatch(me, packet.round, packet.first));
  }
  const { foe, moves, replies } = match;
  foe.ready ||= packet.ready;
  foe.horns = packet.horns;
  if (packet.replies.length > replies[me].length && packet.replies.length <= moves[me].length) replies[me] = packet.replies;
  const move = packet.moves[moves[them].length];
  if (move && phase(match) === 'fire' && replay(match).turn === them && isLegal(match, them, move)) {
    replies[them].push(answer(match, move));
    moves[them].push(move);
  }
  if (phase(match) === 'over') foe.pieces ??= packet.pieces;
}

const isSquare = (n) => Number.isInteger(n) && n >= 0 && n < SQUARES;
const isPiece = (a, size = a?.length) => Array.isArray(a) && a.length === size && size >= 1 && size <= 5 && a.every(isSquare);
const isMove = (m) => m?.type === 'dive'
  || (['shot', 'uav', 'torpedo'].includes(m?.type) && isSquare(m.cell) && (m.type !== 'torpedo' || typeof m.vertical === 'boolean'));
const isReply = (r) => Array.isArray(r?.marks) && r.marks.length <= SIZE
  && r.marks.every((m) => Array.isArray(m) && isSquare(m[0]) && ['miss', 'hit', 'mine'].includes(m[1]))
  && typeof r.decoy === 'boolean' && (r.sunk === null || (isPiece(r.sunk) && r.sunk.length > 1));
const isListOf = (a, check) => Array.isArray(a) && a.length <= SQUARES + POWERS.length && a.every(check);

// Returns null for bad data.
export function parsePacket(d) {
  const ok = Number.isInteger(d?.round) && (d.first === 0 || d.first === 1) && typeof d.ready === 'boolean'
    && Number.isInteger(d.horns) && isListOf(d.moves, isMove) && isListOf(d.replies, isReply)
    && (d.pieces === null || (Array.isArray(d.pieces) && d.pieces.length === PIECES.length
      && d.pieces.every((piece, i) => isPiece(piece, sizeOf(PIECES[i])))));
  return ok ? d : null;
}
