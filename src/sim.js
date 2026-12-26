// Rules, match state and packets. No DOM, no network.
// A square is a number: row * 10 + column. A ship is the list of its squares.

export const SIZE = 10;
export const FLEET = [5, 4, 3, 3, 2, 2, 2];
export const NAMES = { 5: 'carrier', 4: 'battleship', 3: 'cruiser', 2: 'destroyer' };
const SQUARES = SIZE * SIZE;
const FLEET_SQUARES = FLEET.reduce((a, b) => a + b);

export const squareName = (cell) => 'ABCDEFGHIJ'[Math.floor(cell / SIZE)] + (cell % SIZE + 1);

// Placement

// A ship that would stick out is moved back onto the board.
export function shipAt(cell, size, vertical) {
  let row = Math.floor(cell / SIZE), col = cell % SIZE;
  if (vertical) row = Math.min(row, SIZE - size);
  else col = Math.min(col, SIZE - size);
  return Array.from({ length: size }, (_, i) => (row * SIZE + col) + i * (vertical ? SIZE : 1));
}

export const isVertical = (ship) => ship[1] - ship[0] === SIZE;
export const isFree = (ships, ship) => !ships.some((other) => other?.some((cell) => ship.includes(cell)));

export function randomFleet() {
  const ships = [];
  while (ships.length < FLEET.length) {
    const ship = shipAt(Math.floor(Math.random() * SQUARES), FLEET[ships.length], Math.random() < 0.5);
    if (isFree(ships, ship)) ships.push(ship);
  }
  return ships;
}

// Match. Player 0 is the host. `first` is the player who fires first.

export const createMatch = (me, round = 0, first = 0) => ({
  me, round, first,
  ready: false,
  ships: FLEET.map(() => null), // null: not placed yet
  shots: [],
  replies: [], // the other side's answers to my shots: { hit, sunk: null or the ship }
  foe: { ready: false, shots: [], ships: null }, // ships arrive when the match is over
});

export function winner({ me, replies, ships, foe }) {
  if (replies.filter((r) => r.hit).length === FLEET_SQUARES) return me;
  return ships.every((ship) => ship?.every((cell) => foe.shots.includes(cell))) ? 1 - me : null;
}

export function phase(match) {
  if (!match.ready || !match.foe.ready) return 'place';
  return winner(match) === null ? 'fire' : 'over';
}

export const myTurn = (match) => phase(match) === 'fire'
  && (match.shots.length === match.foe.shots.length) === (match.first === match.me);

export function setReady(match) {
  if (match.ships.every(Boolean)) match.ready = true;
}

export function fire(match, cell) {
  if (!myTurn(match) || match.shots.includes(cell)) return false;
  match.shots.push(cell);
  return true;
}

// The answers to all shots at these ships.
export const answers = (ships, shots) => shots.map((cell, i) => {
  const ship = ships.find((s) => s.includes(cell));
  const sofar = shots.slice(0, i + 1);
  return { hit: Boolean(ship), sunk: ship?.every((c) => sofar.includes(c)) ? ship : null };
});

// Packets. Each one holds everything this side has to say.

export const outgoing = (match) => ({
  round: match.round,
  first: match.first,
  ready: match.ready,
  shots: match.shots,
  replies: answers(match.ships, match.foe.shots),
  ships: phase(match) === 'over' ? match.ships : null,
});

export function adopt(match, packet) {
  if (packet.round !== match.round) {
    if (match.me === 0 || packet.round < match.round) return; // only the host starts a round
    Object.assign(match, createMatch(match.me, packet.round, packet.first));
  }
  const { foe } = match;
  foe.ready ||= packet.ready;
  if (packet.replies.length > match.replies.length && packet.replies.length <= match.shots.length) match.replies = packet.replies;
  const shot = packet.shots[foe.shots.length];
  if (shot !== undefined && phase(match) === 'fire' && !myTurn(match) && !foe.shots.includes(shot)) foe.shots.push(shot);
  if (phase(match) === 'over') foe.ships ??= packet.ships;
}

const isSquares = (a) => Array.isArray(a) && a.length <= SQUARES && new Set(a).size === a.length
  && a.every((n) => Number.isInteger(n) && n >= 0 && n < SQUARES);
const isReply = (r) => typeof r?.hit === 'boolean' && (r.sunk === null || (isSquares(r.sunk) && r.sunk.length in NAMES));
const isFleet = (a) => Array.isArray(a) && a.length === FLEET.length && a.every((s, i) => isSquares(s) && s.length === FLEET[i]);

// Returns null for bad data.
export function parsePacket(d) {
  const ok = Number.isInteger(d?.round) && (d.first === 0 || d.first === 1) && typeof d.ready === 'boolean'
    && isSquares(d.shots)
    && Array.isArray(d.replies) && d.replies.length <= SQUARES && d.replies.every(isReply)
    && (d.ships === null || isFleet(d.ships));
  return ok ? d : null;
}
