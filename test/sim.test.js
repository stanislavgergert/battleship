import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PIECES, act, adopt, canAct, createMatch, dive, dives, isFree, isVertical, outgoing, parsePacket, phase, pieceAt,
  randomFleet, replay, setReady, sizeOf, squareName, uavArea,
} from '../src/sim.js';

// What the network does: JSON, then the validator.
const deliver = (from, to) => {
  const packet = parsePacket(JSON.parse(JSON.stringify(outgoing(from))));
  assert.ok(packet, 'own packets are valid');
  adopt(to, packet);
};
const sync = (a, b) => { deliver(a, b); deliver(b, a); };

// Rows A to E hold the ships, G1 to G3 the decoy, J1, J3 and J5 the mines.
const FLEET = [
  [0, 1, 2, 3, 4], [10, 11, 12, 13], [20, 21, 22], [30, 31, 32], [40, 41], [44, 45], [48, 49],
  [60, 61, 62], [90], [92], [94],
];

function start(first = 0, fleets = [FLEET, FLEET]) {
  const host = createMatch(0, 1, first), guest = createMatch(1);
  deliver(host, guest);
  for (const m of [host, guest]) { m.pieces = structuredClone(fleets[m.me]); setReady(m); }
  sync(host, guest);
  return [host, guest];
}

// `me` moves and gets the reply.
function play(me, other, move) {
  assert.ok(act(me, move), `legal: ${JSON.stringify(move)}`);
  sync(me, other);
  assert.deepEqual(replay(me), replay(other), 'both sides agree');
  return replay(me).log.at(-1).reply;
}
const shot = (cell) => ({ type: 'shot', cell });

test('pieces stay on the board', () => {
  assert.deepEqual(pieceAt(9, 3, false), [7, 8, 9]);
  assert.deepEqual(pieceAt(99, 2, true), [89, 99]);
  assert.equal(isVertical(pieceAt(99, 2, true)), true);
  assert.equal(squareName(99), 'J10');
  assert.deepEqual(uavArea(0), [0, 1, 2, 10, 11, 12, 20, 21, 22]);
  assert.deepEqual(uavArea(99), uavArea(88));
});

test('random fleets are complete and never overlap', () => {
  for (let n = 0; n < 200; n++) {
    const pieces = randomFleet();
    assert.deepEqual(pieces.map((p) => p.length), PIECES.map(sizeOf));
    assert.ok(pieces.every((p, i) => isFree(pieces.toSpliced(i, 1), p)));
  }
});

test('one shot per turn, and a repeated packet changes nothing', () => {
  const [host, guest] = start(1);
  assert.equal(act(host, shot(3)), false);
  assert.deepEqual(play(guest, host, shot(3)).marks, [[3, 'hit']]);
  assert.equal(act(guest, shot(4)), false);
  deliver(guest, host);
  assert.equal(host.moves[1].length, 1);
  assert.ok(canAct(host));
  assert.equal(outgoing(host).pieces, null, 'the fleet stays secret during play');
});

test('the UAV sees 9 squares, once, and costs the turn', () => {
  const [host, guest] = start();
  const { marks } = play(host, guest, { type: 'uav', cell: 81 });
  assert.equal(marks.length, 9);
  assert.deepEqual(marks.filter(([, kind]) => kind === 'mine').map(([cell]) => cell), [90, 92]);
  assert.ok(canAct(guest), 'looking at a mine does not set it off');
  play(guest, host, shot(99));
  assert.equal(act(host, { type: 'uav', cell: 50 }), false);
  assert.ok(act(host, shot(81)), 'a square that was only seen can be shot');
});

test('the UAV cannot tell the decoy from a ship', () => {
  const [host, guest] = start();
  assert.ok(play(host, guest, { type: 'uav', cell: 61 }).marks.filter(([, kind]) => kind === 'hit').length === 3);
});

test('a torpedo stops at the first thing and passes squares that were fired at', () => {
  const [host, guest] = start();
  play(host, guest, shot(0));
  assert.deepEqual(play(guest, host, { type: 'torpedo', cell: 57, vertical: true }).marks.length, 10);
  assert.deepEqual(play(host, guest, { type: 'torpedo', cell: 5, vertical: false }).marks, [[1, 'hit']]);
  play(guest, host, shot(98));
  assert.equal(act(host, { type: 'torpedo', cell: 5, vertical: false }), false);
});

test('a mine costs the next turn', () => {
  const [host, guest] = start();
  play(host, guest, shot(90));
  play(guest, host, shot(99));
  assert.equal(canAct(host), false);
  play(guest, host, shot(92)); // the extra turn also ends on a mine
  assert.ok(canAct(host));
  play(host, guest, shot(99));
  assert.ok(canAct(host), 'now the guest is skipped');
});

test('a sunk decoy does not count as a ship', () => {
  const [host, guest] = start();
  let reply;
  for (const cell of [60, 61, 62]) {
    reply = play(host, guest, shot(cell));
    play(guest, host, shot(cell + 10));
  }
  assert.deepEqual([reply.sunk, reply.decoy], [[60, 61, 62], true]);
  assert.deepEqual(replay(host).lost, [0, 0]);
});

test('a dive moves an undamaged ship by one square, once', () => {
  const [host, guest] = start(1);
  play(guest, host, shot(43));
  assert.equal(dives(host, 0).size, 1, 'the carrier can only go right');
  assert.equal(dives(host, 7).size, 0, 'the decoy cannot dive');
  assert.equal(dives(host, 4).has(42), true);
  assert.equal(dives(host, 5).has(43), false, 'not onto a square that was fired at');
  assert.equal(dives(host, 6).has(50), false, 'no wrapping around the edge');
  assert.ok(dive(host, 4, 42));
  sync(host, guest);
  assert.deepEqual(host.pieces[4], [41, 42]);
  assert.deepEqual(play(guest, host, shot(40)).marks, [[40, 'miss']]);
  assert.equal(dive(host, 4, 43), false);
  play(host, guest, shot(77));
  play(guest, host, shot(41));
  assert.equal(dives(host, 4).size, 0, 'a damaged ship cannot dive');
});

test('last stand: two shots with one ship left, a power still ends the turn', () => {
  const [host, guest] = start();
  const targets = FLEET.slice(0, 6).flat();
  targets.forEach((cell, i) => {
    play(host, guest, shot(cell));
    if (i < targets.length - 1) play(guest, host, shot(50 + i % 10 + (i > 9 ? 20 : 0)));
  });
  assert.equal(replay(guest).left, 2);
  play(guest, host, shot(80));
  assert.ok(canAct(guest));
  play(guest, host, shot(81));
  assert.ok(canAct(host));
  play(host, guest, shot(99));
  play(guest, host, { type: 'uav', cell: 11 });
  assert.ok(canAct(host));
});

test('200 random matches: both sides agree and someone wins, then a rematch', () => {
  let host, guest;
  for (let n = 0; n < 200; n++) {
    [host, guest] = start(n % 2, [randomFleet(), randomFleet()]);
    for (let moves = 0; phase(host) !== 'over'; moves++) {
      assert.ok(moves < 300);
      const [me, other] = canAct(host) ? [host, guest] : [guest, host];
      const cell = Math.floor(Math.random() * 100), type = ['shot', 'shot', 'shot', 'uav', 'torpedo', 'dive'][Math.floor(Math.random() * 6)];
      let moved = false;
      if (type === 'dive') {
        const index = Math.floor(Math.random() * 7), [to] = dives(me, index).keys();
        moved = to !== undefined && dive(me, index, to);
      } else moved = act(me, { type, cell, vertical: Math.random() < 0.5 });
      if (!moved) { moves--; continue; }
      sync(me, other);
      const [a, b] = [me, other].map((m) => ({ ...replay(m), log: null }));
      assert.deepEqual(a, b);
      for (const m of [me, other]) assert.ok(m.pieces.every((p, i) => isFree(m.pieces.toSpliced(i, 1), p)));
    }
    sync(host, guest);
    assert.equal(phase(guest), 'over');
    assert.deepEqual(replay(host), replay(guest));
    assert.deepEqual(host.foe.pieces, guest.pieces);
    assert.deepEqual(guest.foe.pieces, host.pieces);
    assert.ok(JSON.stringify(outgoing(host)).length < 16000, 'fits in one PeerJS message');
  }
  const next = createMatch(0, host.round + 1, 1 - host.first);
  deliver(guest, next); // a late packet of the old round
  assert.equal(next.foe.ready, false);
  deliver(next, guest);
  assert.equal(guest.round, 2);
  assert.equal(phase(guest), 'place');
  assert.deepEqual(guest.moves, [[], []]);
});

test('bad packets are rejected', () => {
  const good = outgoing(createMatch(0, 1));
  assert.ok(parsePacket(good));
  const reply = { marks: [], sunk: null, decoy: false };
  const bad = [null, 5, {}, { pick: {} }, { ...good, moves: [shot(100)] }, { ...good, moves: [{ type: 'nuke', cell: 1 }] },
    { ...good, moves: [{ type: 'torpedo', cell: 1 }] }, { ...good, first: 2 }, { ...good, horns: '1' },
    { ...good, replies: [{ ...reply, marks: [[1, 'x']] }] }, { ...good, replies: [{ ...reply, sunk: [1] }] }, { ...good, pieces: [[1, 2]] }];
  for (const packet of bad) assert.equal(parsePacket(packet), null, JSON.stringify(packet));
});
