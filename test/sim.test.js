import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLEET, adopt, answers, createMatch, fire, isFree, isVertical, myTurn, outgoing, parsePacket, phase, randomFleet, setReady, shipAt, squareName, winner } from '../src/sim.js';

// What the network does: JSON, then the validator.
const deliver = (from, to) => {
  const packet = parsePacket(JSON.parse(JSON.stringify(outgoing(from))));
  assert.ok(packet, 'own packets are valid');
  adopt(to, packet);
};

function startMatch(first = 0) {
  const host = createMatch(0, 1, first), guest = createMatch(1);
  deliver(host, guest);
  for (const m of [host, guest]) { m.ships = randomFleet(); setReady(m); }
  deliver(host, guest);
  deliver(guest, host);
  return [host, guest];
}

test('ships stay on the board', () => {
  assert.deepEqual(shipAt(9, 3, false), [7, 8, 9]);
  assert.deepEqual(shipAt(99, 2, true), [89, 99]);
  assert.equal(isVertical(shipAt(99, 2, true)), true);
  assert.equal(squareName(0), 'A1');
  assert.equal(squareName(99), 'J10');
});

test('random fleets are complete and never overlap', () => {
  for (let n = 0; n < 200; n++) {
    const ships = randomFleet();
    assert.deepEqual(ships.map((s) => s.length), FLEET);
    assert.ok(ships.every((s, i) => isFree(ships.toSpliced(i, 1), s)));
  }
});

test('a ship is sunk by the shot on its last square', () => {
  const replies = answers([[0, 1], [5, 15]], [1, 7, 0, 5]);
  assert.deepEqual(replies.map((r) => r.hit), [true, false, true, true]);
  assert.deepEqual(replies.map((r) => r.sunk), [null, null, [0, 1], null]);
});

test('not ready with ships missing', () => {
  const m = createMatch(0, 1);
  setReady(m);
  assert.equal(m.ready, false);
});

test('players take turns, one shot each', () => {
  const [host, guest] = startMatch(1);
  assert.equal(myTurn(host), false);
  assert.equal(fire(host, 3), false);
  assert.equal(fire(guest, 3), true);
  assert.equal(fire(guest, 4), false);
  deliver(guest, host);
  deliver(guest, host); // a repeated packet changes nothing
  assert.deepEqual(host.foe.shots, [3]);
  assert.equal(myTurn(host), true);
  assert.equal(outgoing(host).ships, null, 'the fleet stays secret during play');
});

test('a whole match, then a rematch', () => {
  const [host, guest] = startMatch();
  const targets = guest.ships.flat(); // the host never misses
  for (let i = 0; phase(host) === 'fire'; i++) {
    assert.ok(fire(host, targets[i]));
    deliver(host, guest);
    deliver(guest, host);
    if (phase(guest) === 'over') break;
    assert.ok(fire(guest, i));
    deliver(guest, host);
    deliver(host, guest);
  }
  deliver(host, guest);
  assert.equal(host.shots.length, 21);
  assert.equal(winner(host), 0);
  assert.equal(winner(guest), 0);
  assert.deepEqual(host.foe.ships, guest.ships);
  assert.deepEqual(guest.foe.ships, host.ships);

  const next = createMatch(0, host.round + 1, 1 - host.first);
  deliver(guest, next); // a late packet of the old round
  assert.equal(next.foe.ready, false);
  deliver(next, guest);
  assert.equal(guest.round, 2);
  assert.equal(guest.first, 1);
  assert.equal(phase(guest), 'place');
  assert.deepEqual(guest.shots, []);
});

test('bad packets are rejected', () => {
  const good = outgoing(createMatch(0, 1));
  assert.ok(parsePacket(good));
  const bad = [null, 5, {}, { pick: {} }, { ...good, shots: [100] }, { ...good, shots: [1, 1] }, { ...good, first: 2 },
    { ...good, replies: [{ hit: 1, sunk: null }] }, { ...good, replies: [{ hit: true, sunk: [1] }] }, { ...good, ships: [[1, 2]] }];
  for (const packet of bad) assert.equal(parsePacket(packet), null);
});
