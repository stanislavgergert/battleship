// Synthesized sounds. Silent until unlock() runs inside a user gesture.

const VOLUME = 0.3;
const MAX_SAME = 2; // identical sounds per call; more only adds loudness

let ctx = null;
let master = null;
let noiseBuffer = null;
let muted = false;

export function unlock() {
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Ctor) return;
  if (!ctx) {
    try {
      ctx = new Ctor();
    } catch {
      return; // no audio device: the game stays silent
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOLUME;
    master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  ctx.resume().catch(() => {});
}

export function setMuted(value) {
  muted = value;
  if (master) master.gain.value = muted ? 0 : VOLUME;
}

export function playEvents(events) {
  // While suspended, sounds would pile up and all play at once on resume.
  if (ctx?.state !== 'running' || muted) return;
  const played = {};
  for (const e of events) {
    played[e.type] = (played[e.type] ?? 0) + 1;
    if (played[e.type] <= MAX_SAME) SOUNDS[e.type]?.(e);
  }
}

const SOUNDS = {
  fire() { noise(0.35, 1400, 120, 0.6); tone('sine', 130, 45, 0.3, 0.6); },
  miss() { noise(0.5, 900, 3200, 0.3, 0.25, 0.08); tone('sine', 420, 140, 0.18, 0.2, 0.25); },
  hit() { noise(0.6, 2600, 90, 0.8, 0.25); tone('triangle', 160, 40, 0.45, 0.6, 0.25); },
  sunk() { SOUNDS.hit(); noise(1.4, 700, 60, 0.6, 0.55, 0.05); tone('sawtooth', 190, 45, 1.3, 0.14, 0.6); },
  mine() { SOUNDS.hit(); noise(1.1, 3200, 50, 0.9, 0.3); tone('sine', 90, 28, 1, 0.8, 0.3); },
  duck() { [0.3, 0.55].forEach((delay) => tone('square', 700, 1300, 0.14, 0.16, delay)); },
  uav() { tone('sawtooth', 150, 210, 1.5, 0.12, 0, 0.5); tone('sawtooth', 156, 217, 1.5, 0.12, 0, 0.5); [0.6, 0.9, 1.2].forEach((delay) => tone('sine', 1500, 1500, 0.08, 0.14, delay)); },
  torpedo() { noise(0.3, 700, 2400, 0.4); noise(0.9, 500, 1100, 0.35, 0.15, 0.3); },
  dive() { tone('sine', 420, 420, 0.35, 0.25); tone('sine', 420, 420, 0.35, 0.25, 0.45); noise(1.1, 900, 150, 0.35, 0.4, 0.2); },
  horn() { [98, 123.5, 147].forEach((freq) => tone('sawtooth', freq, freq * 0.985, 1.5, 0.28, 0, 0.12)); },
  win() { [392, 523, 659, 784].forEach((freq, i) => tone('triangle', freq, freq, 0.3, 0.3, 1 + i * 0.14)); },
  lose() { [392, 330, 262].forEach((freq, i) => tone('triangle', freq, freq, 0.35, 0.3, 1 + i * 0.2)); },
};

// A long attack makes a sound that comes closer.
function envelope(start, duration, volume, attack) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  gain.connect(master);
  return gain;
}

function tone(type, from, to, duration, volume, delay = 0, attack = 0.006) {
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + duration);
  osc.connect(envelope(start, duration, volume, attack));
  osc.start(start);
  osc.stop(start + duration);
}

function noise(duration, from, to, volume, delay = 0, attack = 0.006) {
  const start = ctx.currentTime + delay;
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = true; // the buffer is one second long
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + duration);
  source.connect(filter).connect(envelope(start, duration, volume, attack));
  source.start(start, Math.random() * 0.25, duration);
}
