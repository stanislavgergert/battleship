import { playEvents, setMuted, unlock } from './audio.js';
import { cleanCode, host, join } from './link.js';
import { DRONE, drawPiece } from './ships.js';
import {
  NAMES, PIECES, POWERS, SHIPS, SIZE, act, adopt, canAct, createMatch, dive, dives, isFree, isVertical, outgoing,
  parsePacket, phase, pieceAt, randomFleet, replay, setReady, sizeOf, squareName, torpedoLine, uavArea,
} from './sim.js';

const PROTOCOL = {
  version: 2, // raise it whenever the packets or the rules change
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
let picked = 0; // index in PIECES of the piece to place or to dive with, or null
let vertical = false; // for placing, and for the torpedo
let pointed = { own: null, enemy: null }; // the square under the mouse or the keyboard focus
let aim = 'shot'; // or one of POWERS
let shown = { moves: 0, horns: 0, over: false }; // what the sounds and effects have covered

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

const rowOf = (cell) => Math.floor(cell / SIZE) + 2; // grid lines; the first one holds the numbers
const colOf = (cell) => cell % SIZE + 2;
const areaOf = (cells) => {
  const [a, b] = [cells[0], cells.at(-1)];
  return `${rowOf(a)} / ${colOf(a)} / ${rowOf(b) + 1} / ${colOf(b) + 1}`;
};

// entries are the moves against this board, pieces are { kind, cells }.
function drawBoard({ root, squares }, { pieces, entries, pending = null, preview = [], fits = true }) {
  const marks = new Map(), seen = new Map();
  for (const { move, reply } of entries) {
    for (const [cell, kind] of reply.marks) (move.type === 'uav' ? seen : marks).set(cell, kind);
  }
  const latest = entries.at(-1);
  const last = latest && latest.move.type !== 'uav' ? latest.reply.marks.at(-1)?.[0] : undefined;
  squares.forEach((square, cell) => {
    const mark = marks.get(cell) ?? (cell === pending ? 'wait' : '');
    const look = !mark && seen.get(cell);
    const ghost = preview.includes(cell) ? (fits ? ' good' : ' bad') : '';
    square.className = `square ${mark}${look ? ` seen seen-${look}` : ''}${cell === last ? ' last' : ''}${ghost}`;
    const piece = pieces.find(({ cells }) => cells.includes(cell));
    square.ariaLabel = [
      squareName(cell), piece && NAMES[piece.kind], mark === 'wait' ? 'fired' : mark,
      look && `UAV saw ${{ hit: 'a ship', miss: 'nothing', mine: 'a mine' }[look]}`,
    ].filter(Boolean).join(', ');
  });
  for (const old of root.querySelectorAll('.ship')) old.remove();
  for (const { kind, cells } of pieces) {
    const node = el('div', `ship${cells.every((cell) => marks.has(cell)) ? ' sunk' : ''}`, areaOf(cells));
    node.innerHTML = drawPiece(kind, isVertical(cells));
    root.append(node);
  }
}

// A picture that flies over the board once.
function showEffect({ root }, className, cells, html = '') {
  const node = el('div', `fx ${className}`, areaOf(cells));
  node.innerHTML = html;
  node.style.setProperty('--way', cells.length > 1 && isVertical(cells) ? 'to bottom' : 'to right');
  root.append(node);
  setTimeout(() => node.remove(), 1800);
}

const own = createBoard($('own-board'), (cell) => (match.ready ? diveAt(cell) : placeAt(cell)));
const enemy = createBoard($('enemy-board'), attackAt);

// Placement

const nextToPlace = () => {
  const i = match.pieces.indexOf(null);
  return i < 0 ? null : i;
};

function pickUp(i) {
  if (match.pieces[i]?.length > 1) vertical = isVertical(match.pieces[i]);
  match.pieces[i] = null;
  picked = i;
}

function placeAt(cell) {
  if (!role) return;
  const there = match.pieces.findIndex((piece) => piece?.includes(cell));
  if (there >= 0) pickUp(there);
  else if (picked !== null) {
    const piece = pieceAt(cell, sizeOf(PIECES[picked]), vertical);
    if (!isFree(match.pieces, piece)) return;
    match.pieces[picked] = piece;
    picked = nextToPlace();
    pointed.own = null; // no red preview on top of the piece that was just placed
  }
  render();
}

function rotate() {
  if (!role || (match.ready && aim !== 'torpedo')) return;
  vertical = !vertical;
  render();
}

function point(board, cell) {
  if (cell === pointed[board]) return;
  pointed[board] = cell;
  if (role) render();
}

const capital = (text) => text[0].toUpperCase() + text.slice(1);
const tray = PIECES.map((kind, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.innerHTML = `${drawPiece(kind)}${capital(NAMES[kind])} <small></small>`;
  button.addEventListener('click', () => { pickUp(i); render(); });
  $('tray').append(button);
  return button;
});
const targets = PIECES.slice(0, SHIPS).map((kind) => {
  const item = document.createElement('li');
  item.innerHTML = drawPiece(kind);
  $('targets').append(item);
  return item;
});

// Match

function moved(sound) {
  aim = 'shot';
  picked = null;
  if (sound) playEvents([{ type: sound }]);
  send();
  render();
}

function attackAt(cell) {
  if (role && aim !== 'dive' && act(match, aim === 'torpedo' ? { type: aim, cell, vertical } : { type: aim, cell })) {
    moved(aim === 'shot' && 'fire'); // the powers sound when the answer arrives
  }
}

// The first click picks the ship, the second one a square to move it onto.
function diveAt(cell) {
  if (!role || aim !== 'dive') return;
  if (picked !== null && dive(match, picked, cell)) return moved();
  const there = match.pieces.findIndex((piece) => piece.includes(cell));
  picked = there >= 0 && there < SHIPS ? there : null;
  render();
}

function aimWith(power) {
  if (!canAct(match)) return;
  // The torpedo button goes round: row, column, off.
  if (power === 'torpedo' && aim === power && !vertical) vertical = true;
  else {
    aim = aim === power ? 'shot' : power;
    vertical = false;
  }
  picked = null;
  render();
  if (aim === 'dive') own.root.scrollIntoView({ block: 'nearest' });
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

function soundOf({ move, reply }) {
  if (reply.sunk) return reply.decoy ? 'duck' : 'sunk';
  return reply.marks.at(-1)[1];
}

let hornTimer;
function playNews() {
  const { log, winner } = replay(match), over = phase(match) === 'over';
  const events = [];
  for (const entry of log.slice(shown.moves)) {
    const { move, reply, player } = entry, board = player === match.me ? enemy : own;
    if (move.type !== 'shot') events.push({ type: move.type });
    if (move.type === 'uav') showEffect(board, 'uav', reply.marks.map(([cell]) => cell), DRONE);
    if (move.type === 'torpedo') {
      const line = torpedoLine(move.cell, move.vertical);
      showEffect(board, 'torpedo', line.slice(0, line.indexOf(reply.marks.at(-1)[0]) + 1));
    }
    if (move.type === 'shot' || move.type === 'torpedo') events.push({ type: soundOf(entry) });
  }
  if (over && !shown.over) events.push({ type: winner === match.me ? 'win' : 'lose' });
  if (match.foe.horns > shown.horns) {
    events.push({ type: 'horn' });
    $('horn-news').textContent = 'The enemy sounds the horn!';
    clearTimeout(hornTimer);
    hornTimer = setTimeout(() => { $('horn-news').textContent = ''; }, 2500);
  }
  playEvents(events);
  shown = { moves: log.length, horns: match.foe.horns, over };
}

function report({ player, move, reply }) {
  const me = player === match.me, who = me ? 'You' : 'The enemy', whose = me ? 'Your' : 'The enemy';
  if (move.type === 'dive') return `${who} moved a ship by one square.`;
  if (move.type === 'uav') {
    const count = (kind) => reply.marks.filter((mark) => mark[1] === kind).length;
    const ships = count('hit'), mines = count('mine');
    const found = [ships && `${ships} ship square${ships > 1 ? 's' : ''}`, mines && `${mines} mine${mines > 1 ? 's' : ''}`];
    return `${whose} UAV saw ${found.filter(Boolean).join(' and ') || 'only water'} around ${squareName(reply.marks[4][0])}.`;
  }
  const [cell, kind] = reply.marks.at(-1), square = squareName(cell);
  const by = move.type === 'torpedo' ? `${whose} torpedo` : who;
  if (kind === 'mine') return `${by} hit a mine at ${square}. ${me ? 'You lose your' : 'They lose their'} next turn.`;
  if (reply.sunk) return `${by} sank a ${reply.decoy ? 'decoy' : NAMES[reply.sunk.length]} at ${square}${reply.decoy ? '. Quack!' : '.'}`;
  if (kind === 'hit') return `${by} hit a ship at ${square}.`;
  return move.type === 'torpedo' ? `${by} found nothing.` : `${who} missed at ${square}.`;
}

const AIM_HELP = {
  uav: 'UAV: pick the middle of a 3 x 3 area in enemy waters.',
  torpedo: 'Torpedo: pick a line in enemy waters. It starts at the left, or at the top for a column.',
  dive: 'Dive: pick one of your undamaged ships, then a marked square next to it.',
};

function describe(now, { log, turn, left, winner }) {
  if (!match.ready) {
    return ['Place your fleet', `7 ships, a decoy and 3 mines. Click a placed piece to move it.${match.foe.ready ? ' The enemy is ready.' : ''}`];
  }
  if (now === 'place') return ['Waiting for the enemy', 'They are still placing their ships.'];
  if (now === 'over') return [winner === match.me ? 'You win the match' : 'The enemy wins the match', report(log.at(-1))];
  const title = `${turn === match.me ? 'Your turn' : "The enemy's turn"}${left > 1 ? ', 2 shots' : ''}`;
  if (aim !== 'shot') return [title, AIM_HELP[aim]];
  return [title, log.slice(-2).map(report).join(' ') || (turn === match.me ? 'Pick a square in enemy waters.' : 'They have the first shot.')];
}

function render() {
  const now = phase(match), state = replay(match), mine = canAct(match), { me } = match;
  if (match.ready && !mine) {
    aim = 'shot';
    picked = null;
  }
  const diving = match.ready && aim === 'dive';
  let preview = [];
  if (diving && picked !== null) preview = [...dives(match, picked).keys()];
  if (!match.ready && picked !== null && pointed.own !== null) preview = pieceAt(pointed.own, sizeOf(PIECES[picked]), vertical);
  drawBoard(own, {
    pieces: match.pieces.flatMap((cells, i) => (cells ? { kind: PIECES[i], cells } : [])),
    entries: state.log.filter((entry) => entry.player !== me),
    preview,
    fits: diving || isFree(match.pieces, preview),
  });
  own.root.classList.toggle('placing', !match.ready);
  own.root.classList.toggle('powering', diving);

  $('dock').hidden = match.ready;
  tray.forEach((button, i) => {
    button.ariaPressed = String(picked === i);
    button.classList.toggle('placed', Boolean(match.pieces[i]));
    button.querySelector('small').textContent = match.pieces[i] ? 'placed' : '';
  });
  $('rotate').textContent = `${vertical ? '↕' : '↔'} Rotate (R)`;
  $('ready').disabled = nextToPlace() !== null;

  $('enemy').hidden = !match.ready;
  const attacks = state.log.filter((entry) => entry.player === me);
  const sunk = attacks.filter(({ reply }) => reply.sunk).map(({ reply }) => ({ kind: reply.decoy ? 'decoy' : reply.sunk.length, cells: reply.sunk }));
  const target = pointed.enemy;
  drawBoard(enemy, {
    pieces: match.foe.pieces?.map((cells, i) => ({ kind: PIECES[i], cells })) ?? sunk,
    entries: attacks,
    pending: state.waiting ? match.moves[me].at(-1).cell : null,
    preview: target === null ? [] : aim === 'uav' ? uavArea(target) : aim === 'torpedo' ? torpedoLine(target, vertical) : [],
  });
  enemy.root.classList.toggle('aiming', mine && aim === 'shot');
  enemy.root.classList.toggle('powering', aim === 'uav' || aim === 'torpedo');
  const kinds = sunk.map(({ kind }) => kind);
  targets.forEach((item, i) => {
    const at = kinds.indexOf(PIECES[i]);
    if (at >= 0) kinds.splice(at, 1);
    item.classList.toggle('sunk', at >= 0);
    item.ariaLabel = `${NAMES[PIECES[i]]}, ${at >= 0 ? 'sunk' : 'afloat'}`;
  });

  $('powers').hidden = now !== 'fire';
  for (const power of POWERS) {
    const used = match.moves[me].some((move) => move.type === power);
    $(power).disabled = used || !mine;
    $(power).classList.toggle('used', used);
    $(power).ariaPressed = String(aim === power);
    $(power).title = used ? 'Already used' : '';
  }
  $('torpedo').textContent = `Torpedo${aim === 'torpedo' ? (vertical ? ' ↕' : ' ↔') : ''}`;

  const [title, detail] = describe(now, state);
  if ($('title').textContent !== title) $('title').textContent = title;
  if ($('detail').textContent !== detail) $('detail').textContent = detail;
  $('match').classList.toggle('your-turn', now === 'fire' && state.turn === me);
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
  pointed = { own: null, enemy: null };
  aim = 'shot';
  shown = { moves: 0, horns: 0, over: false };
  $('horn-news').textContent = '';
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
$('random').addEventListener('click', () => { match.pieces = randomFleet(); picked = null; render(); });
$('ready').addEventListener('click', () => { setReady(match); send(); render(); });
for (const power of POWERS) $(power).addEventListener('click', () => aimWith(power));
$('horn').addEventListener('click', () => {
  match.horns++;
  playEvents([{ type: 'horn' }]);
  send();
  $('horn').disabled = true;
  setTimeout(() => { $('horn').disabled = false; }, 2000);
});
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

for (const [name, { root, squares }] of Object.entries({ own, enemy })) {
  squares.forEach((square, cell) => {
    square.addEventListener('mouseenter', () => point(name, cell));
    square.addEventListener('focus', () => point(name, cell));
  });
  root.addEventListener('mouseleave', () => point(name, null));
}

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

const sample = randomFleet().map((cells, i) => ({ kind: PIECES[i], cells }));
const salvo = new Map([4, 27, 38, 61, 83, 96].map((cell) => [cell, 'miss']));
for (const { kind, cells } of sample) for (const cell of cells) salvo.delete(cell);
for (const cell of [...sample[1].cells, sample[3].cells[0], sample[5].cells[1]]) salvo.set(cell, 'hit');
drawBoard(createBoard($('sample')), { pieces: sample, entries: [{ move: { type: 'shot' }, reply: { marks: [...salvo] } }] });

readInvite();
