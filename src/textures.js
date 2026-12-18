// Procedural canvas textures — no external assets, everything is generated at boot.
import * as THREE from 'three';
import { RNG } from './rng.js';

export const THEMES = [
  {
    key: 'crypt', name: '苔痕墓穴', en: 'THE MOSSY CRYPT',
    floorTint: 0xaab4a6, wallTint: 0x8d7f68, blockTint: 0xc89054,
    fog: 0x0a1410, bg: 0x060d0a, accent: 0x9dffa0, accent2: 0x5ee7ff,
    hemiSky: 0xe6ffe8, hemiGround: 0x2c2a22, hemiInt: 0.6,
    sunColor: 0xfff1cf, sunInt: 1.9,
    dust: 0xc8ffd4, decor: 'mushroom', hazardRate: 0.0, torchRate: 0.055,
    killColor: 0x8dff8a
  },
  {
    key: 'frost', name: '霜封穹库', en: 'THE FROZEN VAULT',
    floorTint: 0xa9c1d6, wallTint: 0x74859c, blockTint: 0xb98f63,
    fog: 0x071019, bg: 0x050b12, accent: 0x8feaff, accent2: 0x9fbdff,
    hemiSky: 0xe0f4ff, hemiGround: 0x1e2a3a, hemiInt: 0.65,
    sunColor: 0xd6ecff, sunInt: 1.9,
    dust: 0xd8f4ff, decor: 'crystal', hazardRate: 0.0, torchRate: 0.045,
    killColor: 0x9fe6ff
  },
  {
    key: 'ember', name: '烬火熔窟', en: 'THE EMBER HOLLOW',
    floorTint: 0xb08f80, wallTint: 0x6f584f, blockTint: 0xcb8f5f,
    fog: 0x170907, bg: 0x0c0504, accent: 0xff9a4a, accent2: 0xffd06b,
    hemiSky: 0xffd8b0, hemiGround: 0x2a1610, hemiInt: 0.58,
    sunColor: 0xffb277, sunInt: 2.05,
    dust: 0xffb066, decor: 'ember', hazardRate: 0.075, torchRate: 0.075,
    killColor: 0xffa04a
  },
  {
    key: 'sanctum', name: '黄金圣所', en: 'THE GILDED SANCTUM',
    floorTint: 0xcab894, wallTint: 0xa58e68, blockTint: 0xb0783c,
    fog: 0x16110a, bg: 0x0b0805, accent: 0xffd88a, accent2: 0x7dffd4,
    hemiSky: 0xfff2cf, hemiGround: 0x2a2318, hemiInt: 0.62,
    sunColor: 0xffe1a8, sunInt: 1.95,
    dust: 0xffe0a0, decor: 'gold', hazardRate: 0.03, torchRate: 0.07,
    killColor: 0xffd06b
  },
  {
    key: 'void', name: '虚空回廊', en: 'THE VOID REACH',
    floorTint: 0xb3aac7, wallTint: 0x5f587f, blockTint: 0xc9a36a,
    fog: 0x0a0716, bg: 0x06040f, accent: 0xc9a0ff, accent2: 0x5ee7ff,
    hemiSky: 0xe6d8ff, hemiGround: 0x1a1430, hemiInt: 0.6,
    sunColor: 0xcbb8ff, sunInt: 1.85,
    dust: 0xd0b0ff, decor: 'shard', hazardRate: 0.05, torchRate: 0.05,
    killColor: 0xc9a0ff
  }
];

// ─────────────────────────────────────────────────────────────────────────────
// noise utilities
function makeNoise(size, rng, cell, octaves) {
  const out = new Float32Array(size * size);
  const layers = [];
  let c = cell;
  for (let o = 0; o < octaves; o++) {
    const gw = Math.ceil(size / c) + 2;
    const g = new Float32Array(gw * gw);
    for (let i = 0; i < g.length; i++) g[i] = rng.next();
    layers.push({ g, gw, c });
    c = Math.max(2, c / 2);
  }
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0, amp = 1, norm = 0;
      for (const L of layers) {
        const fx = x / L.c, fy = y / L.c;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = smooth(fx - x0), ty = smooth(fy - y0);
        const i00 = L.g[y0 * L.gw + x0], i10 = L.g[y0 * L.gw + x0 + 1];
        const i01 = L.g[(y0 + 1) * L.gw + x0], i11 = L.g[(y0 + 1) * L.gw + x0 + 1];
        const a = i00 + (i10 - i00) * tx;
        const b = i01 + (i11 - i01) * tx;
        v += (a + (b - a) * ty) * amp;
        norm += amp;
        amp *= 0.5;
      }
      out[y * size + x] = v / norm;
    }
  }
  return out;
}

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function shade(hex, f) {
  const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * f)));
  const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * f)));
  const b = Math.min(255, Math.max(0, Math.round((hex & 255) * f)));
  return `rgb(${r},${g},${b})`;
}

function grayShade(v) {
  const c = Math.min(255, Math.max(0, Math.round(v * 255)));
  return `rgb(${c},${c},${c})`;
}

function bumpFromAlbedo(albedoCanvas) {
  const s = albedoCanvas.width;
  const b = canvas(s);
  const ctx = b.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.7) brightness(1.05) blur(0.4px)';
  ctx.drawImage(albedoCanvas, 0, 0);
  return b;
}

function texFrom(cnv, { srgb = true, repeat = 1, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(cnv);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

// ─────────────────────────────────────────────────────────────────────────────
// surface textures (neutral so a single set can be tinted per biome)
function makeFloor(rng) {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  const noise = makeNoise(S, rng, 42, 4);
  const fine = makeNoise(S, rng.fork('fine'), 7, 2);
  ctx.fillStyle = '#c9c4b9';
  ctx.fillRect(0, 0, S, S);
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  const slab = S / 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      let v = 0.78 + (noise[y * S + x] - 0.5) * 0.18 + (fine[y * S + x] - 0.5) * 0.06;
      const mx = Math.min(x % slab, slab - (x % slab));
      const my = Math.min(y % slab, slab - (y % slab));
      const edge = Math.min(mx, my);
      let grout = 0;
      if (edge < 3.5) { grout = 1; v *= 0.7; }
      else if (edge < 6) v *= 0.9;
      else if (edge < 9) v *= 1.03;
      d[i] = d[i + 1] = d[i + 2] = Math.min(255, v * 255);
      if (grout) d[i + 2] *= 0.98;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // cracks
  ctx.lineCap = 'round';
  for (let k = 0; k < 8; k++) {
    let x = rng.float(0, S), y = rng.float(0, S);
    let ang = rng.float(0, Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = rng.int(3, 6);
    for (let s = 0; s < segs; s++) {
      ang += rng.float(-0.7, 0.7);
      const len = rng.float(4, 12);
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(64,60,52,${rng.float(0.14, 0.26)})`;
    ctx.lineWidth = rng.float(0.7, 1.4);
    ctx.stroke();
  }
  // speckles
  for (let k = 0; k < 160; k++) {
    const x = rng.float(0, S), y = rng.float(0, S), r = rng.float(0.4, 1.4);
    ctx.fillStyle = rng.chance(0.5)
      ? `rgba(80,74,64,${rng.float(0.08, 0.2)})`
      : `rgba(255,250,238,${rng.float(0.06, 0.18)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // soft stains
  for (let k = 0; k < 3; k++) {
    const x = rng.float(0, S), y = rng.float(0, S), r = rng.float(18, 46);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(88,82,68,${rng.float(0.07, 0.14)})`);
    g.addColorStop(1, 'rgba(88,82,68,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return { albedo: c, bump: bumpFromAlbedo(c) };
}

function makeWall(rng) {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  const noise = makeNoise(S, rng, 58, 4);
  ctx.fillStyle = '#bcb6a9';
  ctx.fillRect(0, 0, S, S);
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  const rows = 4, bh = S / rows;
  const bw = S / 3;
  for (let y = 0; y < S; y++) {
    const row = Math.floor(y / bh);
    const yy = y % bh;
    const offset = row % 2 === 0 ? 0 : S / 6;
    for (let x = 0; x < S; x++) {
      const xx = (x + offset) % bw;
      const mortar = xx < 4.5 || yy < 4.5;
      let v = 0.74 + (noise[y * S + x] - 0.5) * 0.2;
      if (mortar) v *= 0.66;
      else {
        if (xx < 8) v *= 0.92;
        if (yy < 8) v *= 1.06;
        if (yy > bh - 6) v *= 0.92;
      }
      const i = (y * S + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = Math.min(255, v * 255);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // chips
  for (let k = 0; k < 10; k++) {
    const x = rng.float(0, S), y = rng.float(0, S);
    ctx.fillStyle = `rgba(70,64,56,${rng.float(0.12, 0.26)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rng.float(2, 7), rng.float(1, 4), rng.float(0, 3), 0, Math.PI * 2);
    ctx.fill();
  }
  // faint drips
  for (let k = 0; k < 5; k++) {
    const x = rng.float(0, S);
    const h = rng.float(20, 70);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, `rgba(72,76,64,${rng.float(0.08, 0.16)})`);
    g.addColorStop(1, 'rgba(72,76,64,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, rng.float(2, 7), h);
  }
  return { albedo: c, bump: bumpFromAlbedo(c) };
}

function makeBlock(rng) {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  const noise = makeNoise(S, rng, 30, 4);
  ctx.fillStyle = '#b6a384';
  ctx.fillRect(0, 0, S, S);
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      let v = 0.78 + (noise[y * S + x] - 0.5) * 0.26;
      const grain = Math.sin(y * 0.5 + Math.sin(x * 0.06) * 4) * 0.02;
      v += grain;
      d[i] = Math.min(255, v * 255);
      d[i + 1] = Math.min(255, v * 250);
      d[i + 2] = Math.min(255, v * 236);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // frame
  const pad = 18;
  ctx.strokeStyle = 'rgba(70,52,32,0.65)';
  ctx.lineWidth = 10;
  ctx.strokeRect(pad, pad, S - pad * 2, S - pad * 2);
  ctx.strokeStyle = 'rgba(255,240,210,0.25)';
  ctx.lineWidth = 3;
  ctx.strokeRect(pad + 8, pad + 8, S - pad * 2 - 16, S - pad * 2 - 16);

  // diagonal brace
  ctx.strokeStyle = 'rgba(80,58,34,0.5)';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.moveTo(pad + 12, pad + 12);
  ctx.lineTo(S - pad - 12, S - pad - 12);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,238,205,0.16)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(pad + 12, S - pad - 12);
  ctx.lineTo(S - pad - 12, pad + 12);
  ctx.stroke();

  // rivets
  for (const [x, y] of [[pad + 6, pad + 6], [S - pad - 6, pad + 6], [pad + 6, S - pad - 6], [S - pad - 6, S - pad - 6]]) {
    const g = ctx.createRadialGradient(x - 2, y - 2, 1, x, y, 8);
    g.addColorStop(0, 'rgba(255,245,220,0.8)');
    g.addColorStop(0.5, 'rgba(120,95,60,0.9)');
    g.addColorStop(1, 'rgba(40,30,18,0.9)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  // cracks & scratches
  for (let k = 0; k < 10; k++) {
    ctx.beginPath();
    let x = rng.float(30, S - 30), y = rng.float(30, S - 30);
    ctx.moveTo(x, y);
    for (let s = 0; s < 4; s++) {
      x += rng.float(-18, 18);
      y += rng.float(-18, 18);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(45,32,18,${rng.float(0.15, 0.4)})`;
    ctx.lineWidth = rng.float(0.8, 2);
    ctx.stroke();
  }
  return { albedo: c, bump: bumpFromAlbedo(c) };
}

function makeAbyss(rng) {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  const broad = makeNoise(S, rng, 70, 4);
  const fine = makeNoise(S, rng.fork('fine'), 6, 2);
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const v = 0.44 + (broad[y * S + x] - 0.5) * 0.26 + (fine[y * S + x] - 0.5) * 0.05;
      d[i] = d[i + 1] = d[i + 2] = Math.min(255, Math.max(0, v * 255));
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // soft damp patches, no geometric lines so the underlay never reads as floor
  for (let k = 0; k < 7; k++) {
    const x = rng.float(0, S), y = rng.float(0, S), r = rng.float(22, 62);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(22,24,22,${rng.float(0.12, 0.22)})`);
    g.addColorStop(1, 'rgba(22,24,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // scattered pebbles and cracks
  for (let k = 0; k < 90; k++) {
    const x = rng.float(0, S), y = rng.float(0, S), r = rng.float(0.6, 2.4);
    ctx.fillStyle = rng.chance(0.5)
      ? `rgba(120,116,104,${rng.float(0.06, 0.14)})`
      : `rgba(20,20,18,${rng.float(0.08, 0.18)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * rng.float(0.5, 1), rng.float(0, 3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = 'round';
  for (let k = 0; k < 5; k++) {
    let x = rng.float(0, S), y = rng.float(0, S);
    let ang = rng.float(0, Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < rng.int(4, 7); s++) {
      ang += rng.float(-0.8, 0.8);
      x += Math.cos(ang) * rng.float(6, 16);
      y += Math.sin(ang) * rng.float(6, 16);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `rgba(16,16,14,${rng.float(0.12, 0.2)})`;
    ctx.lineWidth = rng.float(0.8, 1.6);
    ctx.stroke();
  }
  return c;
}

function makeLava(rng) {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  const n1 = makeNoise(S, rng, 26, 5);
  const n2 = makeNoise(S, rng.fork('b'), 12, 3);
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      let v = n1[y * S + x] * 0.7 + n2[y * S + x] * 0.5;
      v = Math.pow(Math.max(0, Math.min(1, (v - 0.32) * 2.1)), 1.5);
      d[i] = 255 * Math.min(1, v * 1.25);
      d[i + 1] = 255 * Math.max(0, (v * 0.85 - 0.28) * 1.5);
      d[i + 2] = 255 * Math.max(0, (v - 0.75) * 2);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function makePortal(rng) {
  const S = 256, c = canvas(S), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const cx = S / 2, cy = S / 2;
  const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, S / 2);
  bg.addColorStop(0, 'rgba(255,255,255,1)');
  bg.addColorStop(0.16, 'rgba(150,255,255,0.85)');
  bg.addColorStop(0.4, 'rgba(40,150,255,0.35)');
  bg.addColorStop(0.75, 'rgba(20,60,140,0.08)');
  bg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);
  // swirl arcs
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 46; k++) {
    const r = rng.float(14, S / 2 - 4);
    const a0 = rng.float(0, Math.PI * 2);
    const span = rng.float(0.3, 1.6);
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + span);
    ctx.strokeStyle = rng.chance(0.55)
      ? `rgba(160,240,255,${rng.float(0.05, 0.3)})`
      : `rgba(255,240,190,${rng.float(0.04, 0.2)})`;
    ctx.lineWidth = rng.float(1, 4);
    ctx.stroke();
  }
  for (let k = 0; k < 60; k++) {
    const a = rng.float(0, Math.PI * 2), r = rng.float(8, S / 2 - 4);
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    ctx.fillStyle = `rgba(220,250,255,${rng.float(0.2, 0.85)})`;
    ctx.beginPath();
    ctx.arc(x, y, rng.float(0.4, 1.6), 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function makeGlow() {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return c;
}

function makeFlame(rng) {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  const n = makeNoise(S, rng, 16, 4);
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const dx = (x - S / 2) / (S / 2);
      const dy = (y - S / 2) / (S / 2);
      const r = Math.sqrt(dx * dx + dy * dy * 0.9);
      let v = 1 - r;
      v += (n[y * S + x] - 0.5) * 0.55 * (1 - r * 0.5);
      v = Math.max(0, Math.min(1, v * 1.5));
      v = Math.pow(v, 1.35);
      d[i] = 255;
      d[i + 1] = 255 * Math.min(1, v * 1.25);
      d[i + 2] = 255 * Math.max(0, v * v * 1.2 - 0.18);
      d[i + 3] = 255 * Math.min(1, v * 2.4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeRing() {
  const S = 128, c = canvas(S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.28, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.78, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  // broken segments
  ctx.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(S / 2 + Math.cos(a) * S * 0.28, S / 2 + Math.sin(a) * S * 0.28);
    ctx.lineTo(S / 2 + Math.cos(a) * S * 0.55, S / 2 + Math.sin(a) * S * 0.55);
    ctx.strokeStyle = `rgba(0,0,0,${0.5 + Math.random() * 0.5})`;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  return c;
}

function makeShadow() {
  const S = 64, c = canvas(S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.32)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return c;
}

// ─────────────────────────────────────────────────────────────────────────────
export function createTextures(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const rng = new RNG(20240917);
  const floor = makeFloor(rng.fork('floor'));
  const wall = makeWall(rng.fork('wall'));
  const block = makeBlock(rng.fork('block'));

  // 4-step toon ramp shared by every stylised material
  const steps = new Uint8Array([56, 118, 190, 255]);
  const toon = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
  toon.minFilter = THREE.NearestFilter;
  toon.magFilter = THREE.NearestFilter;
  toon.generateMipmaps = false;
  toon.needsUpdate = true;

  const t = {
    floorMap: texFrom(floor.albedo, { aniso }),
    floorBump: texFrom(floor.bump, { srgb: false, aniso }),
    wallMap: texFrom(wall.albedo, { aniso }),
    wallBump: texFrom(wall.bump, { srgb: false, aniso }),
    blockMap: texFrom(block.albedo, { aniso }),
    blockBump: texFrom(block.bump, { srgb: false, aniso }),
    abyssMap: texFrom(makeAbyss(rng.fork('abyss')), { aniso }),
    lavaMap: texFrom(makeLava(rng.fork('lava')), { aniso }),
    portalMap: texFrom(makePortal(rng.fork('portal')), { aniso }),
    glow: texFrom(makeGlow(), { srgb: true }),
    flame: texFrom(makeFlame(rng.fork('flame')), { srgb: true }),
    ring: texFrom(makeRing(), { srgb: true }),
    shadow: texFrom(makeShadow(), { srgb: true }),
    spark: texFrom(makeGlow(), { srgb: true }),
    toon
  };
  t.floorMap.repeat.set(1, 1);
  t.toon = toon;
  return t;
}

export function disposeTextures(t) {
  for (const k in t) t[k].dispose();
}
