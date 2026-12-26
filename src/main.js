import { playEvents, setMuted, unlock } from './audio.js';
import { cleanCode, host, join } from './link.js';
import { drawShip } from './ships.js';
import {
  FLEET, NAMES, SIZE, adopt, answers, createMatch, fire, isFree, isVertical, myTurn, outgoing, parsePacket, phase,
  randomFleet, setReady, shipAt, squareName, winner,
} from './sim.js';

const PROTOCOL = {
  version: 1, // raise it whenever the packets or the rules change
  prefix: 'battleships-',
  parsePick: (d) => (typeof d?.pick === 'object' && d.pick !== null ? {} : null), // nothing to pick in this game
  parseInput: parsePacket,
  parseSnapshot: parsePacket,
};

const $ = (id) => document.getElementById(id);
const menu = $('menu');

let match = createMatch(0);
let role = null; // null (not playing), 'host' or 'guest'
let link = null;
let picked = 0; // index in FLEET of the ship to place, or null
let vertical = false;
let pointed = null; // the own square under the mouse or the keyboard focus
let shown = { replies: 0, incoming: 0, over: false }; // what the sounds have covered

// Boards

const el = (tag, className, area) => {
  const node = document.createElement(tag);
  node.className = className;
  node.style.gridArea = area;
  return node;
};

function createBoard(root, onPick = () => {}) {
  root.append(el('div', 'water', ''));
  for (let i = 0; i < SIZE; i++) {
    const column = el('span', '', `1 / ${i + 2}`), row = el('span', '', `${i + 2} / 1`);
    column.textContent = i + 1;
    row.textContent = squareName(i * SIZE)[0];
    column.ariaHidden = row.ariaHidden = 'true';
    root.append(column, row);
  }
  const squares = Array.from({ length: SIZE * SIZE }, (_, cell) => {
    const square = el('button', 'square', `${Math.floor(cell / SIZE) + 2} / ${cell % SIZE + 2}`);
    square.type = 'button';
    square.tabIndex = cell ? -1 : 0; // one tab stop per board, the arrow keys do the rest
    square.addEventListener('click', () => onPick(cell));
    return square;
  });
  root.append(...squares);
  root.addEventListener('focusin', (e) => {
    for (const square of squares) square.tabIndex = square === e.target ? 0 : -1;
  });
  root.addEventListener('keydown', (e) => {
    const cell = squares.indexOf(e.target), col = cell % SIZE;
    const to = {
      ArrowUp: cell - SIZE, ArrowDown: cell + SIZE,
      ArrowLeft: col ? cell - 1 : -1, ArrowRight: col < SIZE - 1 ? cell + 1 : -1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    squares[to]?.focus();
  });
  return { root, squares };
}

// shots and replies have the same order. A shot without a reply is still in the air.
function drawBoard({ root, squares }, { ships, shots, replies, preview = [], fits = true }) {
  squares.forEach((square, cell) => {
    const i = shots.indexOf(cell);
    const mark = i < 0 ? '' : !replies[i] ? 'wait' : replies[i].hit ? 'hit' : 'miss';
    const last = i >= 0 && i === shots.length - 1 ? ' last' : '';
    const ghost = preview.includes(cell) ? (fits ? ' good' : ' bad') : '';
    square.className = `square ${mark}${last}${ghost}`;
    const ship = ships.find((s) => s?.includes(cell));
    square.ariaLabel = [squareName(cell), ship && NAMES[ship.length], mark === 'wait' ? 'fired' : mark].filter(Boolean).join(', ');
  });
  for (const old of root.querySelectorAll('.ship')) old.remove();
  for (const ship of ships.filter(Boolean)) {
    const row = Math.floor(ship[0] / SIZE) + 2, col = ship[0] % SIZE + 2, down = isVertical(ship);
    const sunk = ship.every((cell) => shots.includes(cell));
    const node = el('div', `ship${sunk ? ' sunk' : ''}`, `${row} / ${col} / span ${down ? ship.length : 1} / span ${down ? 1 : ship.length}`);
    node.innerHTML = drawShip(ship.length, down);
    root.append(node);
  }
}

const own = createBoard($('own-board'), placeAt);
const enemy = createBoard($('enemy-board'), shootAt);

// Placement

const nextToPlace = () => {
  const i = match.ships.indexOf(null);
  return i < 0 ? null : i;
};

function pickUp(i) {
  if (match.ships[i]) vertical = isVertical(match.ships[i]);
  match.ships[i] = null;
  picked = i;
}

function placeAt(cell) {
  if (!role || match.ready) return;
  const there = match.ships.findIndex((ship) => ship?.includes(cell));
  if (there >= 0) pickUp(there);
  else if (picked !== null) {
    const ship = shipAt(cell, FLEET[picked], vertical);
    if (!isFree(match.ships, ship)) return;
    match.ships[picked] = ship;
    picked = nextToPlace();
    pointed = null; // no red preview on top of the ship that was just placed
  }
  render();
}

function rotate() {
  if (!role || match.ready) return;
  vertical = !vertical;
  render();
}

function point(cell) {
  if (cell === pointed) return;
  pointed = cell;
  if (role && !match.ready) render();
}

const tray = FLEET.map((size, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.innerHTML = `${drawShip(size)}${NAMES[size][0].toUpperCase()}${NAMES[size].slice(1)} <small></small>`;
  button.addEventListener('click', () => { pickUp(i); render(); });
  $('tray').append(button);
  return button;
});
const targets = FLEET.map((size) => {
  const item = document.createElement('li');
  item.innerHTML = drawShip(size);
  $('targets').append(item);
  return item;
});

// Match

function shootAt(cell) {
  if (!role || !fire(match, cell)) return;
  playEvents([{ type: 'fire' }]);
  send();
  render();
}

const send = () => (role === 'host' ? link.send : link.sendInput)(outgoing(match));

function receive(packet) {
  const before = JSON.stringify(outgoing(match)), { round } = match;
  adopt(match, packet);
  if (match.round !== round) resetView();
  if (JSON.stringify(outgoing(match)) !== before) send(); // most of all: the answer to their shot
  playNews();
  render();
}

const kind = (reply) => (reply.sunk ? 'sunk' : reply.hit ? 'hit' : 'miss');

function playNews() {
  const incoming = answers(match.ships, match.foe.shots), over = phase(match) === 'over';
  const events = [];
  if (match.replies.length > shown.replies) events.push({ type: kind(match.replies.at(-1)) });
  if (incoming.length > shown.incoming) events.push({ type: kind(incoming.at(-1)) });
  if (over && !shown.over) events.push({ type: winner(match) === match.me ? 'win' : 'lose' });
  playEvents(events);
  shown = { replies: match.replies.length, incoming: incoming.length, over };
}

function report(who, shots, replies) {
  const reply = replies.at(-1);
  if (!reply) return '';
  const square = squareName(shots[replies.length - 1]);
  if (reply.sunk) return `${who} sank a ${NAMES[reply.sunk.length]} at ${square}.`;
  return `${who} ${reply.hit ? 'hit a ship' : 'missed'} at ${square}.`;
}

function describe(now, incoming) {
  if (!match.ready) {
    return ['Place your 7 ships', `Pick a ship, then a square. Click a placed ship to move it.${match.foe.ready ? ' Your friend is ready.' : ''}`];
  }
  if (now === 'place') return ['Waiting for your friend', 'They are still placing their ships.'];
  const news = [report('You', match.shots, match.replies), report('Your friend', match.foe.shots, incoming)];
  if (now === 'over') {
    const won = winner(match) === match.me;
    return [won ? 'You win the match' : 'Your friend wins the match', news[won ? 0 : 1]];
  }
  if (!myTurn(match)) return ["Your friend's turn", news.reverse().join(' ')];
  return ['Your turn', news.join(' ').trim() || 'Pick a square in enemy waters.'];
}

function render() {
  const now = phase(match), incoming = answers(match.ready ? match.ships : [], match.foe.shots);
  const preview = !match.ready && picked !== null && pointed !== null ? shipAt(pointed, FLEET[picked], vertical) : [];
  drawBoard(own, { ships: match.ships, shots: match.foe.shots, replies: incoming, preview, fits: isFree(match.ships, preview) });
  own.root.classList.toggle('placing', !match.ready);

  $('dock').hidden = match.ready;
  tray.forEach((button, i) => {
    button.ariaPressed = String(picked === i);
    button.classList.toggle('placed', Boolean(match.ships[i]));
    button.querySelector('small').textContent = match.ships[i] ? 'placed' : '';
  });
  $('rotate').textContent = `${vertical ? '↕' : '↔'} Rotate (R)`;
  $('ready').disabled = nextToPlace() !== null;

  $('enemy').hidden = !match.ready;
  const sunk = match.replies.filter((r) => r.sunk).map((r) => r.sunk);
  drawBoard(enemy, { ships: match.foe.ships ?? sunk, shots: match.shots, replies: match.replies });
  enemy.root.classList.toggle('aiming', myTurn(match));
  const sizes = sunk.map((ship) => ship.length);
  targets.forEach((item, i) => {
    const at = sizes.indexOf(FLEET[i]);
    if (at >= 0) sizes.splice(at, 1);
    item.classList.toggle('sunk', at >= 0);
    item.ariaLabel = `${NAMES[FLEET[i]]}, ${at >= 0 ? 'sunk' : 'afloat'}`;
  });

  const [title, detail] = describe(now, incoming);
  if ($('title').textContent !== title) $('title').textContent = title;
  if ($('detail').textContent !== detail) $('detail').textContent = detail;
  $('match').classList.toggle('your-turn', myTurn(match));
  $('result').hidden = now !== 'over';
  $('rematch').hidden = role === 'guest';
  $('waiting').hidden = role === 'host';
}

// Screens

function showHome(message) {
  $('start').hidden = $('home').hidden = false;
  $('wait').hidden = $('match').hidden = true;
  $('status').textContent = message;
  $('host').focus();
}

function showWait(message) {
  $('home').hidden = $('room').hidden = true;
  $('wait').hidden = false;
  $('status').textContent = message;
  $('cancel').focus();
}

function resetView() {
  picked = 0;
  vertical = false;
  pointed = null;
  shown = { replies: 0, incoming: 0, over: false };
}

function play(newRole) {
  role = newRole;
  match = role === 'host' ? createMatch(0, 1, crypto.getRandomValues(new Uint8Array(1))[0] % 2) : createMatch(1);
  resetView();
  $('start').hidden = true;
  $('match').hidden = false;
  send();
  render();
}

function leave(message = '') {
  role = null;
  link?.close();
  link = null;
  menu.close();
  showHome(message);
}

const partnerLeft = () => leave('Your friend left the game or lost the connection.');

function copyLink() {
  const field = $('invite');
  field.select();
  navigator.clipboard.writeText(field.value).then(
    () => { $('status').textContent = 'Invite link copied. Send it to your friend.'; },
    () => { $('status').textContent = 'Could not copy. The link is selected, press Ctrl+C.'; },
  );
}

function readInvite() {
  const code = cleanCode(new URLSearchParams(location.hash.slice(1)).get('room') ?? '');
  if (!code || role || link) return;
  showHome(`You are invited to room ${code}. Press Join to play.`);
  $('code').value = code;
  $('join').focus();
}

$('host').addEventListener('click', () => {
  showWait('Opening a room…');
  link = host(PROTOCOL, {
    onCode(code) {
      $('room-code').textContent = code;
      $('invite').value = `${location.href.split('#')[0]}#room=${code}`;
      $('room').hidden = false;
      $('status').textContent = 'Waiting for your friend. The match starts when they join.';
      $('copy').focus();
    },
    onJoin: () => play('host'),
    onPick() {},
    onInput: receive,
    onLeave: partnerLeft,
    onNotice: (message) => { $('status').textContent = message; },
    onError: leave,
  });
});

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  showWait('Connecting to your friend…');
  link = join(PROTOCOL, $('code').value, {}, {
    onOpen: () => play('guest'),
    onSnapshot: receive,
    onLeave: partnerLeft,
    onError: leave,
  });
});

$('copy').addEventListener('click', copyLink);
$('cancel').addEventListener('click', () => leave());
$('rotate').addEventListener('click', rotate);
$('random').addEventListener('click', () => { match.ships = randomFleet(); picked = null; render(); });
$('ready').addEventListener('click', () => { setReady(match); send(); render(); });
$('rematch').addEventListener('click', () => {
  match = createMatch(0, match.round + 1, 1 - match.first);
  resetView();
  send();
  render();
});
$('result-leave').addEventListener('click', () => leave());
$('open-menu').addEventListener('click', () => menu.showModal());
$('resume').addEventListener('click', () => menu.close());
$('mute').addEventListener('change', (e) => setMuted(e.target.checked));
$('leave').addEventListener('click', () => leave());

own.squares.forEach((square, cell) => {
  square.addEventListener('mouseenter', () => point(cell));
  square.addEventListener('focus', () => point(cell));
});
own.root.addEventListener('mouseleave', () => point(null));

addEventListener('keydown', (e) => {
  unlock();
  if (!role || menu.open) return; // the browser closes an open dialog on Escape
  if (e.code === 'Escape') {
    e.preventDefault(); // otherwise the browser closes the dialog that this key just opened
    menu.showModal();
  } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) rotate();
});
addEventListener('pointerdown', unlock);
addEventListener('hashchange', readInvite);
addEventListener('pagehide', () => link?.close());

// A sign of life for the other side. Browsers slow down page timers in a background tab, but not a worker's.
const timer = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'])));
timer.onmessage = () => { if (role) send(); };

const sample = randomFleet();
const salvo = [...sample[1], sample[3][0], sample[5][1], 4, 27, 38, 61, 83, 96].filter((cell, i, all) => all.indexOf(cell) === i);
drawBoard(createBoard($('sample')), { ships: sample, shots: salvo, replies: answers(sample, salvo) });

readInvite();
