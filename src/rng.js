// Seeded pseudo-random number generation — every run is reproducible from a seed,
// but nothing about the run is predictable to the player.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class RNG {
  constructor(seed = 1) {
    this.seed = (typeof seed === 'string' ? hashStr(seed) : seed) >>> 0;
    this._r = mulberry32(this.seed);
  }
  next() { return this._r(); }
  float(a = 0, b = 1) { return a + this._r() * (b - a); }
  int(a, b) { return Math.floor(this.float(a, b + 1)); }
  chance(p) { return this._r() < p; }
  sign() { return this._r() < 0.5 ? -1 : 1; }
  pick(arr) { return arr[Math.floor(this._r() * arr.length)]; }
  shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this._r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  weighted(items) {
    let total = 0;
    for (const it of items) total += it.weight;
    let r = this._r() * total;
    for (const it of items) {
      r -= it.weight;
      if (r <= 0) return it;
    }
    return items[items.length - 1];
  }
  // derive a child generator so subsystems don't consume each other's stream
  fork(salt) {
    return new RNG((this.seed ^ hashStr(String(salt))) >>> 0);
  }
}

export function randomSeed() {
  if (window.crypto && window.crypto.getRandomValues) {
    const a = new Uint32Array(1);
    window.crypto.getRandomValues(a);
    return a[0];
  }
  return (Math.random() * 0xffffffff) >>> 0;
}

export function seedLabel(seed) {
  return seed.toString(36).toUpperCase().padStart(7, '0').slice(-7);
}
