// Ship drawings, seen from above. Drawn with the bow to the right, 40 units per square.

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

export function drawShip(size, vertical = false) {
  const end = size * 40;
  const hull = `M8 7H${end - 30}Q${end - 12} 9 ${end - 4} 20Q${end - 12} 31 ${end - 30} 33H8Q2 20 8 7z`;
  const box = vertical ? `0 0 40 ${end}` : `0 0 ${end} 40`;
  // Vertical ships point up.
  return `<svg viewBox="${box}" aria-hidden="true"><g${vertical ? ` transform="translate(0 ${end}) rotate(-90)"` : ''}>`
    + `<path fill="${size === 5 ? '#7d8b90' : '#a9b6b9'}" stroke="#4a565b" stroke-width="2" d="${hull}"/>${DECKS[size]}</g></svg>`;
}
