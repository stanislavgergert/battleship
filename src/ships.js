// Drawings of the pieces, seen from above. Drawn with the bow to the right, 40 units per square.
import { sizeOf } from './sim.js';

const turret = (x, dir = 1) =>
  `<path stroke="#4a565b" stroke-width="3" d="M${x} 17h${dir * 17}M${x} 23h${dir * 17}"/><circle cx="${x}" cy="20" r="7" fill="#74838a"/>`;
const bridge = (x, w) =>
  `<rect x="${x}" y="13" width="${w}" height="14" rx="3" fill="#dfe6e6"/><rect x="${x + w / 2 - 4}" y="16" width="8" height="8" rx="2" fill="#74838a"/>`;

const DECKS = {
  5: '<path stroke="#f4f7f2" stroke-width="2" stroke-dasharray="12 8" d="M16 22h160"/><path stroke="#f4f7f2" stroke-width="2" d="M60 10v22M66 10v22"/><rect x="104" y="7" width="32" height="9" rx="2" fill="#dfe6e6"/>',
  4: turret(30, -1) + bridge(58, 36) + turret(108) + turret(130),
  3: turret(28, -1) + bridge(42, 28) + turret(84),
  2: bridge(18, 20) + turret(50),
};

const DUCK = '<rect x="3" y="7" width="114" height="26" rx="13" fill="#f0a52e" stroke="#8a5a10" stroke-width="2"/>'
  + '<ellipse cx="56" cy="20" rx="24" ry="11" fill="#ffd84d" stroke="#8a5a10" stroke-width="2"/><circle cx="82" cy="20" r="9" fill="#ffd84d" stroke="#8a5a10" stroke-width="2"/>'
  + '<path fill="#e8622f" d="M90 15l11 5-11 5z"/><circle cx="84" cy="16" r="1.8"/><circle cx="84" cy="24" r="1.8"/>';
const MINE = '<path stroke="#0a1418" stroke-width="4" stroke-linecap="round" d="M20 5v30M5 20h30M9 9l22 22M31 9L9 31"/><circle cx="20" cy="20" r="10" fill="#2a363b" stroke="#0a1418" stroke-width="2"/><circle cx="17" cy="17" r="3" fill="#e8452f"/>';

// kind is a ship length, 'decoy' or 'mine', as in PIECES.
export function drawPiece(kind, vertical = false) {
  const end = sizeOf(kind) * 40;
  const hull = `M8 7H${end - 30}Q${end - 12} 9 ${end - 4} 20Q${end - 12} 31 ${end - 30} 33H8Q2 20 8 7z`;
  const box = vertical ? `0 0 40 ${end}` : `0 0 ${end} 40`;
  const drawing = { decoy: DUCK, mine: MINE }[kind]
    ?? `<path fill="${kind === 5 ? '#7d8b90' : '#a9b6b9'}" stroke="#4a565b" stroke-width="2" d="${hull}"/>${DECKS[kind]}`;
  // Vertical pieces point up.
  return `<svg viewBox="${box}" aria-hidden="true"><g${vertical ? ` transform="translate(0 ${end}) rotate(-90)"` : ''}>${drawing}</g></svg>`;
}

export const DRONE = '<svg viewBox="0 0 120 120" aria-hidden="true"><path fill="#dfe6e6" stroke="#4a565b" stroke-width="2" d="M60 14q7 0 7 14v16l47 20v9l-47-9v24l13 9v7l-20-5-20 5v-7l13-9V64L6 73v-9l47-20V28q0-14 7-14z"/><circle cx="60" cy="30" r="4" fill="#e8452f"/></svg>';
