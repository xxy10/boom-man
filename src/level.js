// Procedural dungeon generation + instanced 3D construction.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { THEMES } from './textures.js';

export const CELL = 2;
export const FLOOR = 0;
export const WALL = 1;
export const BLOCK = 2;
export const VOID = 3;

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function mergeParts(parts) {
  const list = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  return merged;
}

export class Level {
  constructor(scene, textures, theme) {
    this.scene = scene;
    this.tex = textures;
    this.theme = theme;
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.disposables = [];
    this.cols = 0;
    this.rows = 0;
    this.grid = null;
    this.hazards = new Set();
    this.loot = new Map();
    this.chests = new Map();
    this.barrels = new Set();
    this.pits = new Set();
    this.wallKinds = new Map();
    this.blockRefs = new Map();
    this.portalActive = false;
    this.isBoss = false;
    this.animated = [];
    this.lavaMat = null;
    this.portal = null;
    this.spawn = { x: 1, z: 1 };
    this.portalCell = { x: 1, z: 1 };
  }

  // ══════════════════════════ helpers ══════════════════════════
  idx(x, z) { return z * this.cols + x; }
  inBounds(x, z) { return x >= 0 && z >= 0 && x < this.cols && z < this.rows; }
  cellAt(x, z) { return this.inBounds(x, z) ? this.grid[this.idx(x, z)] : WALL; }
  isWall(x, z) { return this.cellAt(x, z) === WALL; }
  isBlock(x, z) { return this.cellAt(x, z) === BLOCK; }
  isWalkable(x, z) {
    const t = this.cellAt(x, z);
    return t === FLOOR;
  }
  isSolid(x, z) {
    const t = this.cellAt(x, z);
    return t === WALL || t === BLOCK || t === VOID;
  }
  isVoid(x, z) { return this.cellAt(x, z) === VOID; }
  isBarrel(x, z) { return this.barrels.has(this.idx(x, z)); }
  isHazard(x, z) { return this.hazards.has(this.idx(x, z)); }
  cellToWorld(x, z, y = 0) {
    return new THREE.Vector3((x - (this.cols - 1) / 2) * CELL, y, (z - (this.rows - 1) / 2) * CELL);
  }
  worldToCell(x, z) {
    return {
      x: Math.round(x / CELL + (this.cols - 1) / 2),
      z: Math.round(z / CELL + (this.rows - 1) / 2)
    };
  }

  bfsFrom(sx, sz, ignoreSolids = false) {
    const dist = new Int32Array(this.cols * this.rows).fill(-1);
    const q = [];
    const si = this.idx(sx, sz);
    dist[si] = 0;
    q.push(si);
    let head = 0;
    while (head < q.length) {
      const ci = q[head++];
      const cx = ci % this.cols, cz = (ci / this.cols) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = cx + dx, nz = cz + dz;
        if (!this.inBounds(nx, nz)) continue;
        const ni = this.idx(nx, nz);
        if (dist[ni] !== -1) continue;
        if (!ignoreSolids && !this.isWalkable(nx, nz)) continue;
        dist[ni] = dist[ci] + 1;
        q.push(ni);
      }
    }
    return dist;
  }

  // ══════════════════════════ generation ══════════════════════════
  generate(rng, floor, opts = {}) {
    this.floor = floor;
    const boss = !!opts.boss;
    this.isBoss = boss;
    // arenas grow with depth; shape is carved irregular afterwards
    const growCols = boss ? 31 + 2 * Math.floor((floor - 1) / 5) : 25 + Math.round((floor - 1) * 1.7);
    const growRows = boss ? 23 + 2 * Math.floor((floor - 1) / 5) : 19 + Math.round((floor - 1) * 1.2);
    const cols = Math.max(25, Math.min(61, growCols + (boss ? 0 : rng.int(-2, 2))));
    const rows = Math.max(19, Math.min(45, growRows + (boss ? 0 : rng.int(-2, 2))));
    this.cols = cols;
    this.rows = rows;
    this.grid = new Uint8Array(cols * rows);
    const g = this.grid;

    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        const border = x === 0 || z === 0 || x === cols - 1 || z === rows - 1;
        g[this.idx(x, z)] = border ? WALL : BLOCK;
      }
    }

    this.rooms = [];
    this.hazards.clear();
    this.loot.clear();
    this.chests.clear();
    this.barrels.clear();
    this.pits.clear();
    this.wallKinds.clear();

    if (boss) {
      this._buildBossArena(rng);
    } else {
      this._buildRooms(rng);
    }

    this._addStructures(rng);
    this._erodeBlockMass(rng);
    this._applyShapeMask(rng, boss);
    this._chooseSpawn(rng, boss);

    // ── portal ──
    this._clearArea(this.spawn.x, this.spawn.z, 1);
    let dist = this.bfsFrom(this.spawn.x, this.spawn.z);
    let best = { x: this.spawn.x, z: this.spawn.z, d: -1 };
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = this.idx(x, z);
        if (dist[i] > best.d) best = { x, z, d: dist[i] };
      }
    }
    if (!boss) this.portalCell = { x: best.x, z: best.z };
    this._clearArea(this.portalCell.x, this.portalCell.z, 1);

    dist = this.bfsFrom(this.spawn.x, this.spawn.z);

    // ── hazards (lava pools) ──
    const hazardRate = (boss ? 0.055 : this.theme.hazardRate) + (opts.hazardBonus || 0);
    if (hazardRate > 0) {
      const seeds = [];
      const hcount = Math.floor((cols * rows) * hazardRate * rng.float(0.7, 1.35));
      for (let k = 0; k < hcount; k++) {
        const x = rng.int(1, cols - 2), z = rng.int(1, rows - 2);
        if (this.cellAt(x, z) !== FLOOR) continue;
        if (Math.abs(x - this.spawn.x) + Math.abs(z - this.spawn.z) < 4) continue;
        if (Math.abs(x - this.portalCell.x) + Math.abs(z - this.portalCell.z) < 3) continue;
        seeds.push([x, z]);
      }
      for (const [sx, sz] of seeds) {
        const blob = 1 + rng.int(0, 2);
        let bx = sx, bz = sz;
        for (let s = 0; s < blob; s++) {
          if (this.cellAt(bx, bz) === FLOOR && !this.isHazard(bx, bz)) this.hazards.add(this.idx(bx, bz));
          const d = rng.pick(DIRS);
          bx = Math.max(1, Math.min(cols - 2, bx + d[0]));
          bz = Math.max(1, Math.min(rows - 2, bz + d[1]));
        }
      }
    }

    // remove hazards from spawn / portal
    for (const c of [this.spawn, this.portalCell]) {
      for (const [dx, dz] of [[0, 0], ...DIRS]) {
        const x = c.x + dx, z = c.z + dz;
        if (this.inBounds(x, z)) this.hazards.delete(this.idx(x, z));
      }
    }

    // ── chasms ──
    this._placePits(rng);
    dist = this.bfsFrom(this.spawn.x, this.spawn.z);

    // ── hidden loot in destructible blocks ──
    const candidateBlocks = [];
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        if (this.cellAt(x, z) !== BLOCK) continue;
        if (this.barrels.has(this.idx(x, z))) continue;
        let nearFloor = false;
        for (const [dx, dz] of DIRS) {
          const nx = x + dx, nz = z + dz;
          if (this.inBounds(nx, nz) && this.cellAt(nx, nz) === FLOOR && dist[this.idx(nx, nz)] >= 0) { nearFloor = true; break; }
        }
        if (nearFloor) candidateBlocks.push({ x, z });
      }
    }
    rng.shuffle(candidateBlocks);
    const lootScale = Math.max(1, Math.round((cols * rows) / 700));
    const pools = {
      heart: 2 + Math.floor(lootScale / 2),
      bomb: 3 + lootScale,
      blast: 3 + lootScale,
      speed: 2 + Math.round(lootScale * 0.8),
      relic: 1 + (floor > 4 ? 1 : 0) + (cols >= 40 ? 1 : 0)
    };
    for (const cell of candidateBlocks) {
      if (rng.chance(0.02) && pools.relic > 0) {
        pools.relic--;
        this.chests.set(this.idx(cell.x, cell.z), true);
        this.loot.set(this.idx(cell.x, cell.z), { type: 'relic' });
        continue;
      }
      const r = rng.next();
      let type = null;
      if (r < 0.016 && pools.heart > 0) { type = 'heart'; pools.heart--; }
      else if (r < 0.05 && pools.bomb > 0) { type = 'bomb'; pools.bomb--; }
      else if (r < 0.085 && pools.blast > 0) { type = 'blast'; pools.blast--; }
      else if (r < 0.11 && pools.speed > 0) { type = 'speed'; pools.speed--; }
      else if (r < 0.34) {
        this.loot.set(this.idx(cell.x, cell.z), { type: 'coin', value: rng.int(1, floor > 5 ? 4 : 3) });
        continue;
      }
      if (type) this.loot.set(this.idx(cell.x, cell.z), { type });
    }

    // ── loose pickups on the floor ──
    this.freePickups = [];
    const floorCells = [];
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        if (this.cellAt(x, z) === FLOOR && dist[this.idx(x, z)] > 2 && !this.isHazard(x, z)) floorCells.push({ x, z });
      }
    }
    rng.shuffle(floorCells);
    const freeCoins = rng.int(3, 6) + Math.floor(cols / 22);
    for (let k = 0; k < freeCoins && k < floorCells.length; k++) {
      this.freePickups.push({ ...floorCells[k], type: 'coin', value: rng.int(1, 2) });
    }
    const extraDrops = 1 + (cols >= 42 ? 1 : 0);
    for (let e = 0; e < extraDrops; e++) {
      const idx = freeCoins + e;
      if (idx >= floorCells.length) break;
      if (!rng.chance(e === 0 ? 0.65 : 0.5)) continue;
      const t = rng.weighted([
        { type: 'bomb', weight: 3 }, { type: 'blast', weight: 3 },
        { type: 'speed', weight: 2 }, { type: 'heart', weight: 1 }
      ]);
      this.freePickups.push({ ...floorCells[idx], type: t.type });
    }

    // ── enemy spawn cells ──
    const candidates = [];
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        const d = dist[this.idx(x, z)];
        if (d >= 4 && this.cellAt(x, z) === FLOOR && !this.isHazard(x, z)) candidates.push({ x, z, d });
      }
    }
    rng.shuffle(candidates);
    this.enemySpawns = [];
    const areaBonus = Math.floor((cols * rows) / 320);
    const count = Math.max(1, Math.round(
      (boss ? Math.min(5 + Math.floor(floor / 5), 9) : Math.min(Math.ceil(5 + floor * 1.9 + areaBonus), 40)) *
      (opts.enemyCountMult || 1)
    ));
    const usedSpawns = [];
    const validSpawn = (c, minDist) => {
      if (Math.abs(c.x - this.spawn.x) + Math.abs(c.z - this.spawn.z) < 5) return false;
      if (Math.abs(c.x - this.portalCell.x) + Math.abs(c.z - this.portalCell.z) < 2) return false;
      for (const s of usedSpawns) {
        if (Math.abs(s.x - c.x) + Math.abs(s.z - c.z) < minDist) return false;
      }
      return true;
    };
    for (let k = 0; k < count; k++) {
      let c = null;
      for (const minDist of [4, 3, 2, 1]) {
        c = candidates.find((cand) => !usedSpawns.includes(cand) && validSpawn(cand, minDist)) || null;
        if (c) break;
      }
      if (!c) break;
      usedSpawns.push(c);
      let type;
      if (boss) {
        type = rng.weighted([
          { type: 'slime', weight: 4 }, { type: 'wisp', weight: 3 },
          { type: 'eye', weight: 2 }, { type: 'brute', weight: 1 }
        ]).type;
      } else {
        const table = this._enemyTable(floor);
        type = rng.weighted(table).type;
      }
      const elite = rng.chance(Math.min(0.03 + floor * 0.012 + (opts.eliteBonus || 0), 0.4));
      this.enemySpawns.push({ x: c.x, z: c.z, type, elite });
    }
    this.bossSpawn = boss ? { ...this.portalCell } : null;

    this._decorate(rng);
    this._buildMeshes(rng);
    this._buildPortal();
    this._sweepInvalidObjects();

    this.spawnW = this.cellToWorld(this.spawn.x, this.spawn.z);
    this.portalW = this.cellToWorld(this.portalCell.x, this.portalCell.z);
    return this;
  }

  // Last line of defence: a single mesh with a missing geometry/material can throw
  // inside the renderer every frame and freeze the canvas. Drop those meshes instead.
  _sweepInvalidObjects() {
    const bad = [];
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry || !o.material) bad.push(o);
    });
    for (const o of bad) if (o.parent) o.parent.remove(o);
    if (bad.length) console.warn('[level] dropped ' + bad.length + ' invalid mesh(es)');
  }

  _addStructures(rng) {
    const { cols, rows } = this;
    if (!this.rooms.length) return;
    let barrelCount = 0;
    const maxBarrels = Math.min(26, 6 + Math.floor(this.floor * 1.1) + Math.ceil(this.rooms.length * 0.35));
    const setWall = (x, z, cx, cz) => {
      if (x <= 1 || z <= 1 || x >= cols - 2 || z >= rows - 2) return false;
      if (Math.abs(x - cx) < 2 && Math.abs(z - cz) < 2) return false;
      if (this.grid[this.idx(x, z)] !== FLOOR) return false;
      this.grid[this.idx(x, z)] = WALL;
      return true;
    };
    const setBlock = (x, z, cx, cz) => {
      if (x <= 1 || z <= 1 || x >= cols - 2 || z >= rows - 2) return false;
      if (Math.abs(x - cx) < 2 && Math.abs(z - cz) < 2) return false;
      if (this.grid[this.idx(x, z)] !== FLOOR) return false;
      this.grid[this.idx(x, z)] = BLOCK;
      return true;
    };
    for (const room of this.rooms) {
      const cx = Math.floor(room.x + room.w / 2);
      const cz = Math.floor(room.y + room.h / 2);
      const area = room.w * room.h;
      const formations = this.isBoss ? 2 : Math.max(0, Math.min(6, Math.round(area / 42)));
      for (let f = 0; f < formations; f++) {
        const type = rng.weighted([
          { type: 'line', weight: 3 }, { type: 'L', weight: 3 }, { type: 'block', weight: 2 },
          { type: 'ring', weight: 2 }, { type: 'cross', weight: 1 }
        ]).type;
        const ax = rng.int(room.x + 2, Math.max(room.x + 2, room.x + room.w - 3));
        const az = rng.int(room.y + 2, Math.max(room.y + 2, room.y + room.h - 3));
        let cells = [];
        if (type === 'line') {
          const horiz = rng.chance(0.5);
          const len = rng.int(2, 4);
          for (let i = 0; i < len; i++) cells.push([ax + (horiz ? i : 0), az + (horiz ? 0 : i)]);
        } else if (type === 'L') {
          const sx = rng.sign(), sz = rng.sign();
          cells = [[ax, az], [ax + sx, az], [ax, az + sz]];
        } else if (type === 'block') {
          cells = [[ax, az], [ax + 1, az], [ax, az + 1], [ax + 1, az + 1]];
        } else if (type === 'ring') {
          cells = [[ax - 1, az - 1], [ax + 1, az - 1], [ax - 1, az + 1], [ax + 1, az + 1]];
        } else {
          const sx = rng.sign(), sz = rng.sign();
          cells = [[ax, az], [ax + sx, az], [ax, az + sz], [ax + 2 * sx, az], [ax, az + 2 * sz]];
        }
        for (const [x, z] of cells) setWall(x, z, cx, cz);
        // sprinkle some destructible cover beside the structure
        for (const [x, z] of cells) {
          if (rng.chance(0.35)) setBlock(x + rng.int(-1, 1), z + rng.int(-1, 1), cx, cz);
        }
      }
      // explosive barrels tucked against walls
      const barrelTries = rng.int(1, 3);
      for (let b = 0; b < barrelTries && barrelCount < maxBarrels; b++) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const x = rng.int(room.x + 1, room.x + room.w - 2);
          const z = rng.int(room.y + 1, room.y + room.h - 2);
          if (this.grid[this.idx(x, z)] !== FLOOR) continue;
          let support = false;
          for (const [dx, dz] of DIRS) {
            const t = this.cellAt(x + dx, z + dz);
            if (t === WALL || t === BLOCK) support = true;
          }
          if (!support) continue;
          this.grid[this.idx(x, z)] = BLOCK;
          this.barrels.add(this.idx(x, z));
          barrelCount++;
          break;
        }
      }
    }
  }

  _erodeBlockMass(rng) {
    const { cols, rows } = this;
    const convert = (x, z) => {
      const i = this.idx(x, z);
      if (this.grid[i] !== BLOCK || this.barrels.has(i)) return false;
      this.grid[i] = WALL;
      return true;
    };
    const seeds = [];
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        if (this.grid[this.idx(x, z)] !== BLOCK || this.barrels.has(this.idx(x, z))) continue;
        if (rng.chance(0.21)) seeds.push([x, z]);
      }
    }
    for (const [x, z] of seeds) {
      convert(x, z);
      for (const [dx, dz] of DIRS) {
        if (rng.chance(0.55)) convert(x + dx, z + dz);
      }
    }
  }

  _applyShapeMask(rng, boss) {
    const { cols, rows } = this;
    const inside = new Uint8Array(cols * rows);
    const cx = (cols - 1) / 2 + rng.float(-1.2, 1.2);
    const cz = (rows - 1) / 2 + rng.float(-0.9, 0.9);
    const rx = cols * (boss ? 0.5 : 0.485);
    const rz = rows * (boss ? 0.5 : 0.485);
    const ph = [rng.float(0, 6.283), rng.float(0, 6.283), rng.float(0, 6.283)];
    const lobes = [];
    const lobeCount = boss ? 1 : rng.int(1, 2);
    for (let i = 0; i < lobeCount; i++) {
      const a = rng.float(0, Math.PI * 2);
      lobes.push({
        x: cx + Math.cos(a) * rx * rng.float(0.25, 0.45),
        z: cz + Math.sin(a) * rz * rng.float(0.25, 0.45),
        rx: cols * rng.float(0.14, 0.23),
        rz: rows * rng.float(0.15, 0.26)
      });
    }
    const inMain = (x, z) => {
      const dx = (x - cx) / rx, dz = (z - cz) / rz;
      const ang = Math.atan2(dz, dx);
      const wob = 1 + 0.10 * Math.sin(3 * ang + ph[0]) + 0.07 * Math.sin(5 * ang + ph[1]) +
        0.05 * Math.cos(2 * ang + ph[2]);
      return dx * dx + dz * dz <= wob * wob;
    };
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        let ins = inMain(x, z);
        if (!ins) {
          for (const l of lobes) {
            const dx = (x - l.x) / l.rx, dz = (z - l.z) / l.rz;
            if (dx * dx + dz * dz <= 1) { ins = true; break; }
          }
        }
        if (ins) inside[this.idx(x, z)] = 1;
      }
    }
    let count = 0;
    for (let i = 0; i < inside.length; i++) count += inside[i];
    if (count < cols * rows * 0.42) {
      // shape was too hungry — fall back to a clean oval
      inside.fill(0);
      for (let z = 1; z < rows - 1; z++) {
        for (let x = 1; x < cols - 1; x++) {
          const dx = (x - (cols - 1) / 2) / (cols * 0.5);
          const dz = (z - (rows - 1) / 2) / (rows * 0.5);
          if (dx * dx + dz * dz <= 0.98) inside[this.idx(x, z)] = 1;
        }
      }
    }
    // everything outside becomes an empty drop-off; the silhouette turns irregular
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        const i = this.idx(x, z);
        if (!inside[i]) this.grid[i] = VOID;
      }
    }
    // close the new coastline with walls
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = this.idx(x, z);
        if (!inside[i]) continue;
        if (this.grid[i] === VOID) continue;
        let edge = false;
        for (const [dx, dz] of DIRS) {
          if (!this.inBounds(x + dx, z + dz) || this.grid[this.idx(x + dx, z + dz)] === VOID) { edge = true; break; }
        }
        if (edge) this.grid[i] = WALL;
      }
    }
    // hazard/barrel bookkeeping after the carve
    for (const idx of [...this.hazards]) {
      if (this.grid[idx] !== FLOOR) this.hazards.delete(idx);
    }
    for (const idx of [...this.barrels]) {
      if (this.grid[idx] !== BLOCK) this.barrels.delete(idx);
    }
  }

  _largestComponent() {
    const n = this.cols * this.rows;
    const seen = new Uint8Array(n);
    let best = null;
    for (let start = 0; start < n; start++) {
      if (seen[start] || this.grid[start] !== FLOOR) continue;
      const q = [start];
      const cells = [];
      seen[start] = 1;
      let head = 0;
      while (head < q.length) {
        const ci = q[head++];
        const x = ci % this.cols, z = (ci / this.cols) | 0;
        cells.push({ x, z });
        for (const [dx, dz] of DIRS) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= this.cols || nz >= this.rows) continue;
          const ni = this.idx(nx, nz);
          if (seen[ni] || this.grid[ni] !== FLOOR) continue;
          seen[ni] = 1;
          q.push(ni);
        }
      }
      if (!best || cells.length > best.cells.length) {
        best = { cells, size: cells.length, set: new Set(cells.map((c) => this.idx(c.x, c.z))) };
      }
    }
    return best;
  }

  _openArea(x, z, r = 1) {
    let n = 0;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (this.cellAt(x + dx, z + dz) === FLOOR) n++;
      }
    }
    return n;
  }

  _chooseSpawn(rng, boss) {
    const comp = this._largestComponent();
    if (!comp) {
      this.spawn = { x: (this.cols - 1) >> 1, z: (this.rows - 1) >> 1 };
      if (boss) { this.portalCell = { ...this.spawn }; this.bossSpawn = { ...this.spawn }; }
      return;
    }
    const cx = (this.cols - 1) / 2;
    const hasClear = (c, r = 1) => this._openArea(c.x, c.z, r) >= (2 * r + 1) * (2 * r + 1) - 2;
    if (boss) {
      const cells = comp.cells.filter((c) => hasClear(c, 1));
      const pool = cells.length ? cells : comp.cells;
      const south = pool.slice().sort((a, b) =>
        (Math.abs(a.x - cx) - Math.abs(b.x - cx)) || (b.z - a.z)
      )[0];
      const north = pool.slice().sort((a, b) =>
        (Math.abs(a.x - cx) - Math.abs(b.x - cx)) || (a.z - b.z)
      )[0];
      this.spawn = { x: south.x, z: south.z };
      this.portalCell = { x: north.x, z: north.z };
      if (Math.abs(north.z - south.z) < 5) {
        const alt = pool.slice().sort((a, b) => a.z - b.z)[0];
        if (alt) this.portalCell = { x: alt.x, z: alt.z };
      }
      this.bossSpawn = { ...this.portalCell };
      return;
    }
    const candidates = [];
    for (const room of this.rooms) {
      const x = Math.floor(room.x + room.w / 2);
      const z = Math.floor(room.y + room.h / 2);
      const i = this.idx(x, z);
      if (!comp.set.has(i)) continue;
      if (!hasClear({ x, z }, 1)) continue;
      candidates.push({ x, z, area: room.w * room.h });
    }
    candidates.sort((a, b) => b.area - a.area);
    const pick = candidates.length
      ? candidates[rng.int(0, Math.min(2, candidates.length - 1))]
      : comp.cells.slice().sort((a, b) =>
          (Math.abs(a.x - cx) + Math.abs(a.z - (this.rows - 1) / 2)) -
          (Math.abs(b.x - cx) + Math.abs(b.z - (this.rows - 1) / 2)))[0];
    this.spawn = { x: pick.x, z: pick.z };
  }

  _placePits(rng) {
    const { cols, rows } = this;
    const target = Math.min(28, 4 + Math.floor(this.floor * 1.4) + Math.ceil(this.rooms.length * 0.3));
    const candidates = [];
    for (let z = 2; z < rows - 2; z++) {
      for (let x = 2; x < cols - 2; x++) {
        const i = this.idx(x, z);
        if (this.grid[i] !== FLOOR || this.hazards.has(i)) continue;
        if (Math.abs(x - this.spawn.x) + Math.abs(z - this.spawn.z) < 4) continue;
        if (Math.abs(x - this.portalCell.x) + Math.abs(z - this.portalCell.z) < 3) continue;
        let open = 0;
        for (const [dx, dz] of DIRS) if (this.cellAt(x + dx, z + dz) === FLOOR) open++;
        if (open < 3) continue;
        candidates.push({ x, z });
      }
    }
    rng.shuffle(candidates);
    let placed = 0;
    for (const c of candidates) {
      if (placed >= target) break;
      const i = this.idx(c.x, c.z);
      if (this.grid[i] !== FLOOR) continue;
      let adjacentPit = false;
      for (const [dx, dz] of DIRS) if (this.pits.has(this.idx(c.x + dx, c.z + dz))) adjacentPit = true;
      if (adjacentPit) continue;
      this.grid[i] = VOID;
      this.pits.add(i);
      placed++;
    }
    // never let a pit sever the route to the portal
    let guard = 0;
    while (guard++ < 30) {
      const dist = this.bfsFrom(this.spawn.x, this.spawn.z);
      if (dist[this.idx(this.portalCell.x, this.portalCell.z)] >= 0) break;
      const idx = [...this.pits].pop();
      if (idx === undefined) break;
      this.grid[idx] = FLOOR;
      this.pits.delete(idx);
    }
  }

  _enemyTable(floor) {    if (floor <= 1) return [
      { type: 'slime', weight: 60 }, { type: 'wisp', weight: 40 }
    ];
    if (floor === 2) return [
      { type: 'slime', weight: 38 }, { type: 'wisp', weight: 34 }, { type: 'eye', weight: 28 }
    ];
    if (floor === 3) return [
      { type: 'slime', weight: 20 }, { type: 'wisp', weight: 28 }, { type: 'eye', weight: 28 }, { type: 'brute', weight: 24 }
    ];
    if (floor === 4) return [
      { type: 'slime', weight: 12 }, { type: 'wisp', weight: 24 }, { type: 'eye', weight: 26 },
      { type: 'brute', weight: 22 }, { type: 'bomber', weight: 16 }
    ];
    return [
      { type: 'wisp', weight: 22 }, { type: 'eye', weight: 25 }, { type: 'brute', weight: 24 },
      { type: 'bomber', weight: 20 }, { type: 'slime', weight: 9 }
    ];
  }

  _buildBossArena(rng) {
    const { cols, rows } = this;
    // wide arena floor
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) this.grid[this.idx(x, z)] = FLOOR;
    }
    this.rooms = [{ x: 2, y: 2, w: cols - 4, h: rows - 4 }];
    // scattered soft blocks in the side bands
    for (let z = 2; z < rows - 2; z++) {
      for (let x = 2; x < cols - 2; x++) {
        const edge = Math.min(x, cols - 1 - x, z, rows - 1 - z);
        if (edge < 4 && rng.chance(0.42)) this.grid[this.idx(x, z)] = BLOCK;
      }
    }
    // four pillars
    const cx = (cols - 1) >> 1, cz = (rows - 1) >> 1;
    for (const [ox, oz] of [[-4, -2], [4, -2], [-4, 3], [4, 3]]) {
      const px = cx + ox, pz = cz + oz;
      for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
        if (px + dx > 0 && px + dx < cols - 1 && pz + dz > 0 && pz + dz < rows - 1) {
          this.grid[this.idx(px + dx, pz + dz)] = WALL;
        }
      }
    }
    // lava crosses
    for (let x = 4; x < cols - 4; x += 4) {
      this.grid[this.idx(x, 5)] = FLOOR;
      this.hazards.add(this.idx(x, 6));
    }
    for (let z = 6; z < rows - 4; z += 3) {
      this.hazards.add(this.idx(5, z));
      this.hazards.add(this.idx(cols - 6, z));
    }
  }

  _buildRooms(rng) {
    const { cols, rows } = this;
    // BSP partition
    const leaves = [];
    const split = (node, depth) => {
      const canH = node.w > 10;
      const canV = node.h > 9;
      if (depth <= 0 || (!canH && !canV)) { leaves.push(node); return; }
      let horiz;
      if (canH && canV) horiz = node.w > node.h * 1.15 ? true : node.h > node.w * 1.15 ? false : rng.chance(0.5);
      else horiz = canH;
      if (horiz) {
        const cut = rng.int(Math.floor(node.w * 0.38), Math.floor(node.w * 0.62));
        split({ x: node.x, y: node.y, w: cut, h: node.h }, depth - 1);
        split({ x: node.x + cut, y: node.y, w: node.w - cut, h: node.h }, depth - 1);
      } else {
        const cut = rng.int(Math.floor(node.h * 0.38), Math.floor(node.h * 0.62));
        split({ x: node.x, y: node.y, w: node.w, h: cut }, depth - 1);
        split({ x: node.x, y: node.y + cut, w: node.w, h: node.h - cut }, depth - 1);
      }
    };
    split({ x: 1, y: 1, w: cols - 2, h: rows - 2 }, cols >= 46 || rows >= 34 ? 5 : 4);

    // inset leaves into compact chambers: keep a thick wall between rooms so the
    // maze layer has real mass to carve through instead of one open arena
    for (const leaf of leaves) {
      if (leaf.w < 6 || leaf.h < 6) continue;
      const rw = Math.max(4, Math.floor(leaf.w * rng.float(0.42, 0.58)));
      const rh = Math.max(4, Math.floor(leaf.h * rng.float(0.42, 0.58)));
      if (rw > leaf.w - 2 || rh > leaf.h - 2) continue;
      const room = {
        x: leaf.x + rng.int(1, Math.max(1, leaf.w - rw - 1)),
        y: leaf.y + rng.int(1, Math.max(1, leaf.h - rh - 1)),
        w: rw, h: rh
      };
      this.rooms.push(room);
      for (let z = room.y; z < room.y + room.h; z++) {
        for (let x = room.x; x < room.x + room.w; x++) {
          if (x > 0 && z > 0 && x < cols - 1 && z < rows - 1) this.grid[this.idx(x, z)] = FLOOR;
        }
      }
    }
    if (this.rooms.length < 3) {
      // tiny fallback: three chambers instead of opening the entire floor
      const fw = Math.max(5, Math.min(8, Math.floor(cols * 0.26)));
      const fh = Math.max(4, Math.min(6, Math.floor(rows * 0.24)));
      this.rooms = [
        { x: 3, y: 3, w: fw, h: fh },
        { x: Math.max(3, cols - fw - 4), y: 3, w: fw, h: fh },
        { x: Math.max(3, Math.floor((cols - fw) / 2)), y: Math.max(3, rows - fh - 4), w: fw, h: fh }
      ];
      for (const room of this.rooms) {
        for (let z = room.y; z < room.y + room.h; z++) {
          for (let x = room.x; x < room.x + room.w; x++) {
            if (x > 0 && z > 0 && x < cols - 1 && z < rows - 1) this.grid[this.idx(x, z)] = FLOOR;
          }
        }
      }
    }

    // connect rooms (randomised chain + extra loops)
    const order = rng.shuffle(this.rooms);
    for (let i = 1; i < order.length; i++) {
      this._carveCorridor(rng, this._center(order[i - 1]), this._center(order[i]));
      if (rng.chance(0.32) && order.length > 2) {
        this._carveCorridor(rng, this._center(order[i]), this._center(rng.pick(order)));
      }
    }
    // every room connected to a random other (extra loops for mobility)
    for (let k = 0; k < Math.ceil(order.length / 3); k++) {
      if (order.length < 2) break;
      this._carveCorridor(rng, this._center(rng.pick(order)), this._center(rng.pick(order)));
    }

    // labyrinth layer: a braided perfect maze threaded through the solid mass,
    // then stitched back into the room graph where it does not already touch.
    const maze = this._carveMaze(rng);
    this._stitchMazeToRooms(rng, maze);

    // sprinkle destructible cover in rooms
    for (const room of this.rooms) {
      const cx = room.x + room.w / 2, cz = room.y + room.h / 2;
      for (let z = room.y; z < room.y + room.h; z++) {
        for (let x = room.x; x < room.x + room.w; x++) {
          if (x <= 0 || z <= 0 || x >= cols - 1 || z >= rows - 1) continue;
          if (this.grid[this.idx(x, z)] !== FLOOR) continue;
          const dx = Math.abs(x - cx), dz = Math.abs(z - cz);
          if (dx < 1.6 && dz < 1.6) continue; // keep room centers open
          if (rng.chance(0.17)) this.grid[this.idx(x, z)] = BLOCK;
        }
      }
      // block clusters
      const clusters = rng.int(0, room.w * room.h > 48 ? 2 : 1);
      for (let c = 0; c < clusters; c++) {
        let bx = rng.int(room.x + 1, room.x + room.w - 2);
        let bz = rng.int(room.y + 1, room.y + room.h - 2);
        const len = rng.int(2, 4);
        const dir = rng.pick(DIRS);
        for (let s = 0; s < len; s++) {
          const x = bx + dir[0] * s, z = bz + dir[1] * s;
          if (this.cellAt(x, z) === FLOOR && Math.abs(x - cx) + Math.abs(z - cz) > 2) {
            this.grid[this.idx(x, z)] = BLOCK;
          }
        }
      }
    }

    // pillars / wall accents inside rooms
    for (const room of this.rooms) {
      if (rng.chance(0.7)) {
        const px = rng.int(room.x + 1, room.x + room.w - 2);
        const pz = rng.int(room.y + 1, room.y + room.h - 2);
        if (this.cellAt(px, pz) === FLOOR) this.grid[this.idx(px, pz)] = WALL;
        if (rng.chance(0.5) && this.cellAt(px + 1, pz) === FLOOR) this.grid[this.idx(px + 1, pz)] = WALL;
      }
    }

    // random rubble in the solid mass to suggest tunnels
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        if (this.grid[this.idx(x, z)] === BLOCK && rng.chance(0.02)) {
          this.grid[this.idx(x, z)] = FLOOR;
        }
      }
    }
  }

  // Braided perfect maze on a 3-cell lattice: 1-wide winding passages separated
  // by thick destructible walls. A handful of extra links keep it from becoming
  // a pure dead-end labyrinth.
  _carveMaze(rng) {
    const { cols, rows } = this;
    // Big floors use a wider lattice: thicker walls between passages read as a
    // proper labyrinth and keep the open-floor ratio in check.
    const step = cols >= 40 || rows >= 30 ? 4 : 3;
    const xs = [];
    const zs = [];
    for (let x = 2; x <= cols - 3; x += step) xs.push(x);
    for (let z = 2; z <= rows - 3; z += step) zs.push(z);
    const nx = xs.length, nz = zs.length;
    if (nx < 3 || nz < 3) return { nodes: [], cells: new Set() };

    const cells = new Set();
    const carve = (x, z) => {
      if (x <= 0 || z <= 0 || x >= cols - 1 || z >= rows - 1) return;
      const i = this.idx(x, z);
      this.grid[i] = FLOOR;
      cells.add(i);
    };
    const connect = (i1, j1, i2, j2) => {
      const ax = xs[i1], bx = xs[i2], az = zs[j1], bz = zs[j2];
      if (ax === bx) {
        for (let z = Math.min(az, bz); z <= Math.max(az, bz); z++) carve(ax, z);
      } else {
        for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) carve(x, az);
      }
    };

    const visited = new Uint8Array(nx * nz);
    const stack = [];
    const start = rng.int(0, nx * nz - 1);
    visited[start] = 1;
    stack.push(start);
    const nodes = [{ x: xs[start % nx], z: zs[(start / nx) | 0] }];
    while (stack.length) {
      const cur = stack[stack.length - 1];
      const ci = cur % nx, cj = (cur / nx) | 0;
      const cand = [];
      if (ci > 0 && !visited[cur - 1]) cand.push(cur - 1);
      if (ci < nx - 1 && !visited[cur + 1]) cand.push(cur + 1);
      if (cj > 0 && !visited[cur - nx]) cand.push(cur - nx);
      if (cj < nz - 1 && !visited[cur + nx]) cand.push(cur + nx);
      if (!cand.length) { stack.pop(); continue; }
      const next = rng.pick(cand);
      visited[next] = 1;
      const ni = next % nx, nj = (next / nx) | 0;
      connect(ci, cj, ni, nj);
      stack.push(next);
      nodes.push({ x: xs[ni], z: zs[nj] });
    }

    // extra links => loops / multiple routes
    const extra = Math.round(nx * nz * 0.13);
    for (let k = 0; k < extra; k++) {
      const i = rng.int(0, nx - 1), j = rng.int(0, nz - 1);
      if (i < nx - 1 && (j === nz - 1 || rng.chance(0.5))) connect(i, j, i + 1, j);
      else if (j < nz - 1) connect(i, j, i, j + 1);
    }
    return { nodes, cells };
  }

  _stitchMazeToRooms(rng, maze) {
    if (!maze || !maze.nodes.length || !this.rooms.length) return;
    let linked = false;
    for (const room of this.rooms) {
      if (linked) break;
      for (let z = room.y; z < room.y + room.h && !linked; z++) {
        for (let x = room.x; x < room.x + room.w; x++) {
          if (maze.cells.has(this.idx(x, z))) { linked = true; break; }
          for (const [dx, dz] of DIRS) {
            if (maze.cells.has(this.idx(x + dx, z + dz))) { linked = true; break; }
          }
        }
      }
    }
    if (linked) return;
    // fallback: join the closest room to the closest lattice node
    let best = null;
    let bd = Infinity;
    for (const room of this.rooms) {
      const c = this._center(room);
      for (const n of maze.nodes) {
        const d = Math.abs(n.x - c.x) + Math.abs(n.z - c.z);
        if (d < bd) { bd = d; best = { c, n }; }
      }
    }
    if (best) this._carveCorridor(rng, best.c, best.n);
  }

  _center(room) {
    return { x: Math.floor(room.x + room.w / 2), z: Math.floor(room.y + room.h / 2) };
  }

  _carveCorridor(rng, a, b) {
    const wide = rng.chance(0.22);
    const horizFirst = rng.chance(0.5);
    const carve = (x, z) => {
      if (x <= 0 || z <= 0 || x >= this.cols - 1 || z >= this.rows - 1) return;
      this.grid[this.idx(x, z)] = FLOOR;
      if (wide) {
        const nx = Math.min(this.cols - 2, x + 1), nz = Math.min(this.rows - 2, z + 1);
        this.grid[this.idx(nx, z)] = FLOOR;
        this.grid[this.idx(x, nz)] = FLOOR;
      }
    };
    if (horizFirst) {
      for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) carve(x, a.z);
      for (let z = Math.min(a.z, b.z); z <= Math.max(a.z, b.z); z++) carve(b.x, z);
    } else {
      for (let z = Math.min(a.z, b.z); z <= Math.max(a.z, b.z); z++) carve(a.x, z);
      for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) carve(x, b.z);
    }
  }

  _clearArea(cx, cz, r) {
    for (let z = cz - r; z <= cz + r; z++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (!this.inBounds(x, z)) continue;
        if (x === 0 || z === 0 || x === this.cols - 1 || z === this.rows - 1) continue;
        const i = this.idx(x, z);
        if (this.grid[i] === VOID) continue;
        this.grid[i] = FLOOR;
        this.hazards.delete(i);
        this.barrels.delete(i);
      }
    }
  }

  // ══════════════════════════ decor ══════════════════════════
  _decorate(rng) {
    this.decorSpots = [];
    const cols = this.cols, rows = this.rows;
    const walk = [];
    for (let z = 1; z < rows - 1; z++) {
      for (let x = 1; x < cols - 1; x++) {
        if (this.cellAt(x, z) !== FLOOR || this.isHazard(x, z)) continue;
        let nearWall = false;
        for (const [dx, dz] of DIRS) if (this.isWall(x + dx, z + dz)) nearWall = true;
        walk.push({ x, z, nearWall });
      }
    }
    rng.shuffle(walk);
    const target = Math.min(30, Math.floor(walk.length * 0.045) + 5);
    let placed = 0;
    for (const c of walk) {
      if (placed >= target) break;
      if (c.x === this.spawn.x && c.z === this.spawn.z) continue;
      if (Math.abs(c.x - this.portalCell.x) + Math.abs(c.z - this.portalCell.z) < 2) continue;
      const r = rng.next();
      let type;
      if (c.nearWall && r < 0.42) type = 'torch';
      else if (r < 0.3) type = this.theme.decor;
      else if (r < 0.55) type = this.theme.decor;
      else continue;
      this.decorSpots.push({ ...c, type });
      placed++;
    }
  }

  // ══════════════════════════ meshes ══════════════════════════
  _buildMeshes(rng) {
    const { cols, rows, tex } = this;
    const theme = this.theme;
    const gradient = tex.toon;

    // dark underlay: rough ground, deliberately ungridded so it never reads as playable floor.
    // The margin is generous because the top-down camera can pan out to the level rim.
    const baseTex = tex.abyssMap.clone();
    baseTex.repeat.set((cols + 96) / 9, (rows + 96) / 9);
    baseTex.needsUpdate = true;
    const baseGeo = new THREE.PlaneGeometry((cols + 96) * CELL, (rows + 96) * CELL);
    const baseMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, map: baseTex, color: new THREE.Color(theme.wallTint).multiplyScalar(0.48)
    });
    this.disposables.push(baseGeo, baseMat, baseTex);
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.38;
    base.receiveShadow = true;
    this.group.add(base);
    this.basePlane = base;

    const floorGeo = new THREE.BoxGeometry(CELL, 0.34, CELL);
    const floorMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, map: tex.floorMap, bumpMap: tex.floorBump, bumpScale: 0.04,
      color: theme.floorTint
    });
    this.disposables.push(floorGeo, floorMat);

    const wallGeo = new RoundedBoxGeometry(CELL, 2.25, CELL, 3, 0.075);
    const wallMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, map: tex.wallMap, bumpMap: tex.wallBump, bumpScale: 0.06,
      color: theme.wallTint
    });
    const brokenGeo = new RoundedBoxGeometry(CELL, 1.3, CELL * 0.98, 3, 0.07);
    const columnGeo = this._buildColumnGeo();
    const columnMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, color: theme.wallTint, bumpMap: tex.wallBump, bumpScale: 0.03,
      flatShading: true
    });
    const propGeo = this._buildPropGeo(theme.key);
    const propTint = { crypt: 0x9fbd83, frost: 0xc8f0ff, ember: 0x8a4630, sanctum: 0xe0bb66, void: 0x9c86cf }[theme.key] || theme.wallTint;
    const propGlow = { crypt: 0x3a7a2a, frost: 0x2a8aae, ember: 0xff641e, sanctum: 0x9a6a1a, void: theme.accent }[theme.key] || 0x000000;
    const propMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, color: propTint, emissive: propGlow,
      emissiveIntensity: (theme.key === 'void' || theme.key === 'frost') ? 0.55 : 0.28,
      flatShading: true
    });

    const blockGeo = new RoundedBoxGeometry(CELL * 0.94, 1.86, CELL * 0.94, 3, 0.085);
    const blockMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, map: tex.blockMap, bumpMap: tex.blockBump, bumpScale: 0.05,
      color: theme.blockTint
    });
    const chestMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, map: tex.blockMap, bumpMap: tex.blockBump, bumpScale: 0.05,
      color: 0xffd36a, emissive: 0x9a5a08, emissiveIntensity: 0.75
    });
    const barrelGeo = this._buildBarrelGeo();
    const barrelMat = new THREE.MeshToonMaterial({
      gradientMap: gradient, color: 0xc0602f, emissive: 0x5a1a06, emissiveIntensity: 0.6
    });
    this.disposables.push(
      wallGeo, wallMat, brokenGeo, columnGeo, columnMat, propGeo, propMat,
      blockGeo, blockMat, chestMat, barrelGeo, barrelMat
    );

    const floors = [];
    const wallGroups = { cube: [], broken: [], column: [], prop: [] };
    const crates = [], barrels = [], chests = [];
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        const i = this.idx(x, z);
        const t = this.grid[i];
        if (t === VOID) continue;
        if (t === WALL) {
          let rim = false;
          for (const [dx, dz] of DIRS) {
            if (this.cellAt(x + dx, z + dz) === VOID) { rim = true; break; }
          }
          let kind;
          if (rim) {
            kind = rng.chance(0.8) ? 'cube' : (rng.chance(0.5) ? 'broken' : 'column');
          } else {
            const r = rng.next();
            kind = r < 0.36 ? 'cube' : r < 0.54 ? 'broken' : r < 0.74 ? 'column' : 'prop';
          }
          this.wallKinds.set(i, kind);
          wallGroups[kind].push({ x, z });
          continue;
        }
        floors.push({ x, z });
        if (t === BLOCK) {
          if (this.chests.has(i)) chests.push({ x, z });
          else if (this.barrels.has(i)) barrels.push({ x, z });
          else crates.push({ x, z });
        }
      }
    }

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const col = new THREE.Color();
    const makeInstanced = (geo, mat, cells, cfg = {}) => {
      const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cells.length));
      mesh.count = cells.length;
      mesh.castShadow = cfg.cast !== false;
      mesh.receiveShadow = cfg.receive !== false;
      cells.forEach((c, i) => {
        const y = typeof cfg.y === 'function' ? cfg.y(c, i) : (cfg.y ?? 0);
        p.copy(this.cellToWorld(c.x, c.z, y));
        const rx = typeof cfg.rotX === 'function' ? cfg.rotX(c, i) : (cfg.rotX ?? 0);
        const ry = typeof cfg.rotY === 'function' ? cfg.rotY(c, i) : (cfg.rotY ?? 0);
        q.setFromEuler(new THREE.Euler(rx, ry, 0));
        const sc = typeof cfg.scale === 'function' ? cfg.scale(c, i) : (cfg.scale ?? 1);
        s.set(sc, sc, sc);
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
        const v = typeof cfg.color === 'function' ? cfg.color(c, i) : (cfg.color ?? (0.86 + rng.float(0, 0.24)));
        col.setRGB(v, v, v);
        mesh.setColorAt(i, col);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
      return mesh;
    };

    this.floorMesh = makeInstanced(floorGeo, floorMat, floors, {
      y: () => -0.17 + rng.float(-0.01, 0.01),
      rotY: () => (rng.chance(0.5) ? 0 : Math.PI / 2),
      cast: false, receive: true
    });

    this.wallMeshes = {};
    this.wallMeshes.cube = makeInstanced(wallGeo, wallMat, wallGroups.cube, {
      y: 1.125, rotY: () => (rng.chance(0.5) ? 0 : Math.PI / 2)
    });
    this.wallMeshes.broken = makeInstanced(brokenGeo, wallMat, wallGroups.broken, {
      y: 0.68, rotY: () => rng.float(-0.08, 0.08)
    });
    this.wallMeshes.column = makeInstanced(columnGeo, columnMat, wallGroups.column, {
      y: 0, rotY: () => rng.float(0, Math.PI * 2), scale: () => rng.float(0.9, 1.06)
    });
    this.wallMeshes.prop = makeInstanced(propGeo, propMat, wallGroups.prop, {
      y: 0.02, rotY: () => rng.float(0, Math.PI * 2), scale: () => rng.float(0.88, 1.1)
    });
    this.wallMesh = this.wallMeshes.cube;

    const blockMesh = makeInstanced(blockGeo, blockMat, crates, {
      y: 0.93, rotY: () => rng.float(-0.05, 0.05)
    });
    crates.forEach((c, i) => {
      this.blockRefs.set(this.idx(c.x, c.z), { mesh: blockMesh, index: i, gold: false });
    });
    this.blockMesh = blockMesh;

    const barrelMesh = makeInstanced(barrelGeo, barrelMat, barrels, {
      y: 0.02, rotY: () => rng.float(0, Math.PI * 2)
    });
    barrels.forEach((c, i) => {
      this.blockRefs.set(this.idx(c.x, c.z), { mesh: barrelMesh, index: i, gold: false, barrel: true });
    });
    this.barrelMesh = barrelMesh;

    const chestMesh = makeInstanced(blockGeo, chestMat, chests, {
      y: 0.93, rotY: 0, color: 1
    });
    chests.forEach((c, i) => {
      this.blockRefs.set(this.idx(c.x, c.z), { mesh: chestMesh, index: i, gold: true });
    });
    chestMesh.count = chests.length;
    this.chestMesh = chestMesh;

    // chasms: dark shafts with a glowing rim
    if (this.pits.size) {
      const pitCells = [...this.pits].map((idx) => ({ x: idx % cols, z: (idx / cols) | 0 }));
      const shaftGeo = new THREE.BoxGeometry(CELL * 0.97, 2.0, CELL * 0.97);
      const shaftMat = new THREE.MeshBasicMaterial({ color: 0x04050a, side: THREE.BackSide, fog: true });
      const rimGeo = new THREE.RingGeometry(0.66, 0.98, 20);
      const rimMat = new THREE.MeshBasicMaterial({
        color: theme.accent, transparent: true, opacity: 0.32,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
      });
      this.disposables.push(shaftGeo, shaftMat, rimGeo, rimMat);
      const shaftMesh = makeInstanced(shaftGeo, shaftMat, pitCells, {
        y: -1.0, rotX: 0, cast: false, receive: false, color: 1
      });
      const rimMesh = makeInstanced(rimGeo, rimMat, pitCells, {
        y: 0.035, rotX: -Math.PI / 2, cast: false, receive: false, color: 1
      });
      this.pitMesh = shaftMesh;
      this.pitRim = rimMesh;
    }

    this.chestMesh = chestMesh;

    // outer ruined parapet framing the arena (visual only, no collision)
    const off = 4;
    const ringCells = [];
    for (let x = 1 - off; x <= cols - 2 + off; x++) {
      ringCells.push({ x, z: 1 - off });
      ringCells.push({ x, z: rows - 2 + off });
    }
    for (let z = 2 - off; z <= rows - 3 + off; z++) {
      ringCells.push({ x: 1 - off, z });
      ringCells.push({ x: cols - 2 + off, z });
    }
    const outerCells = ringCells.filter(() => !rng.chance(0.22));
    const outerMat = new THREE.MeshToonMaterial({
      gradientMap: tex.toon, map: tex.wallMap, bumpMap: tex.wallBump, bumpScale: 0.04,
      color: new THREE.Color(theme.wallTint).multiplyScalar(0.42)
    });
    this.disposables.push(outerMat);
    const outerMesh = new THREE.InstancedMesh(wallGeo, outerMat, Math.max(1, outerCells.length));
    outerMesh.castShadow = true;
    outerMesh.receiveShadow = true;
    let oi = 0;
    for (const c of outerCells) {
      const h = rng.float(0.75, 2.3);
      p.copy(this.cellToWorld(c.x, c.z, -0.38 + h / 2));
      q.setFromEuler(new THREE.Euler(0, rng.chance(0.5) ? 0 : Math.PI / 2, 0));
      s.set(1, h / 2.25, 1);
      m.compose(p, q, s);
      outerMesh.setMatrixAt(oi, m);
      const v = 0.65 + rng.float(0, 0.3);
      col.setRGB(v, v, v);
      outerMesh.setColorAt(oi, col);
      oi++;
    }
    outerMesh.count = oi;
    outerMesh.instanceMatrix.needsUpdate = true;
    if (outerMesh.instanceColor) outerMesh.instanceColor.needsUpdate = true;
    this.group.add(outerMesh);
    this.outerMesh = outerMesh;

    // scattered rubble on the outer floor
    const rubbleMat = new THREE.MeshToonMaterial({
      gradientMap: tex.toon, map: tex.wallMap,
      color: new THREE.Color(theme.wallTint).multiplyScalar(0.58), flatShading: true
    });
    this.disposables.push(rubbleMat);
    const rubbleGeo = new THREE.DodecahedronGeometry(0.45, 0);
    this.disposables.push(rubbleGeo);
    const rubbleMesh = new THREE.InstancedMesh(rubbleGeo, rubbleMat, 34);
    for (let i = 0; i < 34; i++) {
      const ang = rng.float(0, Math.PI * 2);
      const rad = Math.max(cols, rows) * CELL * 0.5 + rng.float(4, 14);
      p.set(Math.cos(ang) * rad, -0.18 + rng.float(0.05, 0.3), Math.sin(ang) * rad);
      q.setFromEuler(new THREE.Euler(rng.float(0, 3), rng.float(0, 3), rng.float(0, 3)));
      s.setScalar(rng.float(0.5, 1.4));
      m.compose(p, q, s);
      rubbleMesh.setMatrixAt(i, m);
      const v = 0.7 + rng.float(0, 0.3);
      col.setRGB(v, v, v);
      rubbleMesh.setColorAt(i, col);
    }
    rubbleMesh.instanceMatrix.needsUpdate = true;
    if (rubbleMesh.instanceColor) rubbleMesh.instanceColor.needsUpdate = true;
    rubbleMesh.castShadow = true;
    rubbleMesh.receiveShadow = true;
    this.group.add(rubbleMesh);

    // lava
    if (this.hazards.size > 0) {
      const lavaMat = new THREE.MeshStandardMaterial({
        color: 0x8a2c08,
        emissive: 0xff5a12, emissiveIntensity: 2.2,
        emissiveMap: tex.lavaMap, map: tex.lavaMap,
        roughness: 0.55, metalness: 0.1,
        transparent: true, opacity: 0.96
      });
      const lavaGeo = new THREE.PlaneGeometry(CELL * 0.99, CELL * 0.99);
      this.disposables.push(lavaMat, lavaGeo);
      this.lavaMat = lavaMat;
      // one instanced draw call for every lava tile, even on the largest floors
      const lavaCells = [...this.hazards].map((idx) => ({ x: idx % cols, z: (idx / cols) | 0 }));
      this.lavaMesh = makeInstanced(lavaGeo, lavaMat, lavaCells, {
        y: 0.012, rotX: -Math.PI / 2, cast: false, receive: false, color: 1
      });
      // one flickering light for the largest cluster area (perf friendly)
      const lavaLight = new THREE.PointLight(0xff6a20, 8, 14, 2);
      let first = null;
      for (const idx of this.hazards) { first = idx; break; }
      if (first !== null) {
        lavaLight.position.copy(this.cellToWorld(first % cols, (first / cols) | 0, 1.4));
        this.group.add(lavaLight);
        this.lavaLight = lavaLight;
      }
    }

    this._buildDecor(rng);
  }

  _buildColumnGeo() {
    const base = new THREE.CylinderGeometry(0.98, 1.04, 0.3, 8);
    base.translate(0, 0.15, 0);
    const shaft = new THREE.CylinderGeometry(0.64, 0.8, 1.85, 8);
    shaft.translate(0, 1.22, 0);
    const neck = new THREE.CylinderGeometry(0.84, 0.68, 0.22, 8);
    neck.translate(0, 2.25, 0);
    const cap = new THREE.CylinderGeometry(1.0, 0.86, 0.2, 8);
    cap.translate(0, 2.46, 0);
    return mergeParts([base, shaft, neck, cap]);
  }

  _buildBarrelGeo() {
    const body = new THREE.CylinderGeometry(0.52, 0.64, 1.5, 10, 1);
    body.translate(0, 0.77, 0);
    const band1 = new THREE.TorusGeometry(0.585, 0.05, 4, 14);
    band1.rotateX(Math.PI / 2);
    band1.translate(0, 0.42, 0);
    const band2 = band1.clone();
    band2.translate(0, 0.72, 0);
    const top = new THREE.SphereGeometry(0.52, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    top.scale(1, 0.28, 1);
    top.translate(0, 1.5, 0);
    const fuse = new THREE.CylinderGeometry(0.032, 0.045, 0.2, 5);
    fuse.rotateZ(-0.4);
    fuse.translate(0.19, 1.66, 0.02);
    return mergeParts([body, band1, band2, top, fuse]);
  }

  _buildPropGeo(key) {
    const parts = [];
    if (key === 'crypt') {
      const stem = new THREE.CylinderGeometry(0.2, 0.34, 1.05, 7);
      stem.translate(-0.25, 0.52, 0.1);
      const cap = new THREE.SphereGeometry(0.82, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
      cap.scale(1, 0.52, 1);
      cap.translate(-0.25, 1.04, 0.1);
      const stem2 = new THREE.CylinderGeometry(0.11, 0.19, 0.6, 6);
      stem2.translate(0.55, 0.3, -0.4);
      const cap2 = new THREE.SphereGeometry(0.44, 12, 7, 0, Math.PI * 2, 0, Math.PI / 2);
      cap2.scale(1, 0.55, 1);
      cap2.translate(0.55, 0.58, -0.4);
      parts.push(stem, cap, stem2, cap2);
    } else if (key === 'frost') {
      const crystals = [
        [-0.36, 0.1, 0.95, 0.27, 0.25],
        [0.28, -0.22, 1.35, 0.24, -0.3],
        [0.05, 0.42, 0.65, 0.19, 0.1],
        [-0.1, -0.3, 0.75, 0.16, 0.35]
      ];
      for (const [ox, oz, h, r, tilt] of crystals) {
        const cone = new THREE.ConeGeometry(r, h, 5);
        cone.rotateZ(tilt * 0.6);
        cone.rotateX(oz * 0.5);
        cone.translate(ox, h / 2, oz);
        parts.push(cone);
      }
    } else if (key === 'ember') {
      const rock = new THREE.DodecahedronGeometry(0.78, 0);
      rock.scale(1.1, 0.9, 1.0);
      rock.translate(0, 0.68, 0);
      const rock2 = new THREE.DodecahedronGeometry(0.42, 0);
      rock2.translate(0.62, 0.35, -0.35);
      const spike = new THREE.ConeGeometry(0.16, 0.9, 4);
      spike.rotateZ(0.4);
      spike.translate(-0.4, 1.15, 0.2);
      parts.push(rock, rock2, spike);
    } else if (key === 'sanctum') {
      const base = new THREE.BoxGeometry(1.1, 0.3, 1.1);
      base.translate(0, 0.15, 0);
      const body = new THREE.CapsuleGeometry(0.3, 0.85, 5, 8);
      body.translate(0, 1.0, 0);
      const head = new THREE.SphereGeometry(0.29, 12, 10);
      head.translate(0, 1.72, 0);
      const armL = new THREE.CapsuleGeometry(0.09, 0.5, 4, 6);
      armL.rotateZ(0.5);
      armL.translate(-0.43, 1.18, 0);
      const armR = armL.clone();
      armR.translate(0.86, 0, 0);
      parts.push(base, body, head, armL, armR);
    } else {
      const base = new THREE.BoxGeometry(1.05, 0.3, 1.05);
      base.translate(0, 0.15, 0);
      const spire = new THREE.ConeGeometry(0.58, 2.15, 4);
      spire.translate(0, 1.35, 0);
      const shard1 = new THREE.OctahedronGeometry(0.3, 0);
      shard1.translate(-0.55, 0.72, 0.1);
      const shard2 = new THREE.OctahedronGeometry(0.22, 0);
      shard2.translate(0.5, 0.5, -0.3);
      parts.push(base, spire, shard1, shard2);
    }
    return mergeParts(parts);
  }

  _decorMat(color, emissive, intensity = 0.6, metalness = 0.1, roughness = 0.6) {
    const mat = new THREE.MeshToonMaterial({
      gradientMap: this.tex.toon, color, emissive, emissiveIntensity: intensity,
      flatShading: true
    });
    this.disposables.push(mat);
    return mat;
  }

  _buildDecor(rng) {
    const theme = this.theme;
    const group = new THREE.Group();
    this.group.add(group);
    this.decorGroup = group;
    const accent = theme.accent;
    const glowTex = this.tex.glow;
    const flameTex = this.tex.flame;

    const mats = {
      dark: this._decorMat(0x2a2a2e, 0x000000, 0, 0.3, 0.8),
      stone: this._decorMat(theme.wallTint, 0x000000, 0, 0.05, 0.9),
      accent: this._decorMat(accent, accent, 1.1, 0.2, 0.4),
      accentSoft: this._decorMat(accent, accent, 0.45, 0.1, 0.7),
      gold: this._decorMat(0xffce63, 0x9a6200, 0.35, 0.85, 0.25),
      ember: this._decorMat(0x903010, 0xff5a10, 1.6, 0.2, 0.6)
    };

    const makeTorch = (pos) => {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.05, 6), mats.dark);
      pole.position.y = 0.52;
      pole.castShadow = true;
      g.add(pole);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.07, 0.12, 8), mats.stone);
      bowl.position.y = 1.08;
      g.add(bowl);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: flameTex, color: accent, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      sprite.scale.set(0.75, 1.05, 1);
      sprite.position.y = 1.42;
      g.add(sprite);
      g.position.copy(pos);
      group.add(g);
      this.animated.push({ type: 'torch', sprite, base: 0.9, phase: rng.float(0, 10) });
    };

    const makeMushroom = (pos) => {
      const g = new THREE.Group();
      const n = rng.int(2, 4);
      for (let i = 0; i < n; i++) {
        const h = rng.float(0.15, 0.34), r = rng.float(0.1, 0.19);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.3, r * 0.4, h, 5), mats.stone);
        stem.position.set(rng.float(-0.3, 0.3), h / 2, rng.float(-0.3, 0.3));
        const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), mats.accentSoft);
        cap.scale.y = 0.6;
        cap.position.copy(stem.position).setY(h + r * 0.12);
        g.add(stem, cap);
        const dot = new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTex, color: accent, transparent: true, opacity: 0.5,
          blending: THREE.AdditiveBlending, depthWrite: false
        }));
        dot.scale.setScalar(r * 2.6);
        dot.position.copy(cap.position);
        g.add(dot);
      }
      g.position.copy(pos);
      group.add(g);
    };

    const makeCrystal = (pos) => {
      const g = new THREE.Group();
      const n = rng.int(2, 5);
      for (let i = 0; i < n; i++) {
        const h = rng.float(0.35, 0.95), r = rng.float(0.07, 0.15);
        const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), mats.accent);
        c.position.set(rng.float(-0.35, 0.35), h / 2, rng.float(-0.35, 0.35));
        c.rotation.z = rng.float(-0.35, 0.35);
        c.rotation.x = rng.float(-0.35, 0.35);
        c.castShadow = true;
        g.add(c);
      }
      g.position.copy(pos);
      group.add(g);
    };

    const makeEmber = (pos) => {
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rng.float(0.1, 0.22), 0), mats.dark);
        rock.position.set(rng.float(-0.35, 0.35), 0.08, rng.float(-0.35, 0.35));
        rock.rotation.set(rng.float(0, 3), rng.float(0, 3), rng.float(0, 3));
        g.add(rock);
        const emberMat = new THREE.SpriteMaterial({
          map: flameTex, color: 0xff7a2a, transparent: true, opacity: 0.8,
          blending: THREE.AdditiveBlending, depthWrite: false
        });
        const sp = new THREE.Sprite(emberMat);
        sp.scale.setScalar(rng.float(0.35, 0.7));
        sp.position.copy(rock.position).setY(0.16);
        g.add(sp);
        this.animated.push({ type: 'torch', sprite: sp, base: sp.scale.x, phase: rng.float(0, 10) });
      }
      g.position.copy(pos);
      group.add(g);
    };

    const makeGold = (pos) => {
      const g = new THREE.Group();
      const n = rng.int(3, 7);
      for (let i = 0; i < n; i++) {
        const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.035, 12), mats.gold);
        coin.position.set(rng.float(-0.3, 0.3), 0.02 + i * 0.025, rng.float(-0.3, 0.3));
        coin.rotation.y = rng.float(0, 3);
        coin.rotation.z = rng.float(-0.2, 0.2);
        g.add(coin);
      }
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffc85a, transparent: true, opacity: 0.35,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      sp.scale.setScalar(1.4);
      sp.position.y = 0.25;
      g.add(sp);
      g.position.copy(pos);
      group.add(g);
    };

    const makeShard = (pos) => {
      const g = new THREE.Group();
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), mats.accent);
      s.position.y = 0.9;
      g.add(s);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: accent, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      sp.scale.setScalar(1.5);
      sp.position.y = 0.9;
      g.add(sp);
      g.position.copy(pos);
      group.add(g);
      this.animated.push({ type: 'float', mesh: s, baseY: 0.9, phase: rng.float(0, 10), speed: rng.float(0.4, 0.9) });
    };

    for (const spot of this.decorSpots) {
      const base = this.cellToWorld(spot.x, spot.z, 0);
      const jitter = () => new THREE.Vector3(rng.float(-0.55, 0.55), 0, rng.float(-0.55, 0.55));
      if (spot.type === 'torch') {
        // nudge toward nearest wall
        let ox = 0, oz = 0;
        for (const [dx, dz] of DIRS) {
          if (this.isWall(spot.x + dx, spot.z + dz)) { ox = dx * 0.72; oz = dz * 0.72; break; }
        }
        makeTorch(base.clone().add(new THREE.Vector3(ox, 0, oz)));
      } else if (spot.type === 'mushroom') makeMushroom(base.clone().add(jitter()));
      else if (spot.type === 'crystal') makeCrystal(base.clone().add(jitter()));
      else if (spot.type === 'ember') makeEmber(base.clone().add(jitter()));
      else if (spot.type === 'gold') makeGold(base.clone().add(jitter()));
      else if (spot.type === 'shard') makeShard(base.clone().add(jitter()));
    }
  }

  _buildPortal() {
    const g = new THREE.Group();
    const theme = this.theme;
    const accent = theme.accent2;

    const stoneMat = new THREE.MeshToonMaterial({
      gradientMap: this.tex.toon, color: 0x22262e, emissive: 0x0a1a22, emissiveIntensity: 1
    });
    const ringMat = new THREE.MeshToonMaterial({
      gradientMap: this.tex.toon, color: accent, emissive: accent, emissiveIntensity: 0.5
    });
    const discMat = new THREE.MeshBasicMaterial({
      map: this.tex.portalMap, color: 0x6f8899, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: accent, transparent: true, opacity: 0.055,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    this.disposables.push(stoneMat, ringMat, discMat, beamMat);

    const platform = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.5, 0.16, 24), stoneMat);
    platform.position.y = 0.08;
    platform.receiveShadow = true;
    g.add(platform);

    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.16, 0.065, 8, 40), ringMat);
    ring1.rotation.x = -Math.PI / 2;
    ring1.position.y = 0.21;
    g.add(ring1);

    const runeRing = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.04, 6, 36), ringMat);
    runeRing.position.y = 1.12;
    g.add(runeRing);

    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.9, 40), discMat);
    disc.position.y = 1.12;
    g.add(disc);

    const groundDisc = new THREE.Mesh(new THREE.CircleGeometry(1.02, 40), discMat.clone());
    groundDisc.rotation.x = -Math.PI / 2;
    groundDisc.position.y = 0.19;
    g.add(groundDisc);
    this.disposables.push(groundDisc.material);

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.95, 6.5, 20, 1, true), beamMat);
    beam.position.y = 3.3;
    g.add(beam);

    const light = new THREE.PointLight(accent, 0.5, 11, 2);
    light.position.y = 1.5;
    g.add(light);

    g.position.copy(this.cellToWorld(this.portalCell.x, this.portalCell.z, 0));
    this.group.add(g);
    this.portal = { group: g, ring1, runeRing, disc, groundDisc, beam, light, discMat, beamMat, groundMat: groundDisc.material, ringMat, stoneMat };
    this.setPortalActive(false);
    if (this.isBoss) g.visible = false;
  }

  setPortalActive(active) {
    this.portalActive = active;
    if (!this.portal) return;
    const p = this.portal;
    if (active) p.group.visible = true;
    const accent = this.theme.accent2;
    p.ringMat.emissiveIntensity = active ? 2.4 : 0.18;
    p.ringMat.color.setHex(active ? accent : 0x3a4450);
    p.ringMat.emissive.setHex(active ? accent : 0x22303a);
    p.discMat.color.setHex(active ? 0xffffff : 0x556677);
    p.discMat.opacity = active ? 0.95 : 0.015;
    p.groundMat.color.setHex(active ? 0xffffff : 0x556677);
    p.groundMat.opacity = active ? 0.75 : 0.08;
    p.beamMat.opacity = active ? 0.13 : 0.0;
    p.light.intensity = active ? 9 : 0.4;
  }

  removeBlock(x, z) {
    const i = this.idx(x, z);
    if (this.grid[i] !== BLOCK) return null;
    const ref = this.blockRefs.get(i);
    this.grid[i] = FLOOR;
    const barrel = this.barrels.has(i);
    this.barrels.delete(i);
    if (ref) {
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      ref.mesh.setMatrixAt(ref.index, zero);
      ref.mesh.instanceMatrix.needsUpdate = true;
      this.blockRefs.delete(i);
    }
    const loot = this.loot.get(i) || null;
    this.loot.delete(i);
    const gold = this.chests.has(i);
    this.chests.delete(i);
    return { loot, gold, barrel };
  }

  update(dt, time) {
    if (this.lavaMat) {
      this.lavaMat.map.offset.x = time * 0.012;
      this.lavaMat.map.offset.y = time * 0.02;
      this.lavaMat.emissiveIntensity = 2.0 + Math.sin(time * 2.1) * 0.35;
    }
    if (this.lavaLight) {
      this.lavaLight.intensity = 7 + Math.sin(time * 5.3) * 2 + Math.sin(time * 11.7) * 1.2;
    }
    for (const a of this.animated) {
      if (a.type === 'torch') {
        const f = 0.82 + Math.sin(time * 9 + a.phase) * 0.1 + Math.sin(time * 23 + a.phase * 2) * 0.06;
        a.sprite.scale.set(a.base * f * 0.9, a.base * f * 1.15, 1);
      } else if (a.type === 'float') {
        a.mesh.position.y = a.baseY + Math.sin(time * a.speed + a.phase) * 0.15;
        a.mesh.rotation.y += dt * 0.7;
        a.mesh.rotation.x = Math.sin(time * 0.5 + a.phase) * 0.3;
      }
    }
    if (this.portal && this.portal.group.visible) {
      const p = this.portal;
      p.ring1.rotation.z += dt * (this.portalActive ? 1.2 : 0.15);
      p.runeRing.rotation.z -= dt * (this.portalActive ? 0.8 : 0.1);
      p.disc.rotation.z += dt * (this.portalActive ? 0.55 : 0.06);
      p.groundDisc.rotation.z -= dt * (this.portalActive ? 1.5 : 0.1);
      const pulse = this.portalActive ? 1 + Math.sin(time * 3) * 0.06 : 1;
      p.runeRing.scale.setScalar(pulse);
      p.disc.scale.setScalar(pulse);
      if (this.portalActive) p.light.intensity = 8 + Math.sin(time * 5) * 2.5;
    }
  }

  // exploration percentage helper (for minimap label)
  reachablePercent(playerCell) {
    if (!playerCell) return 0;
    const dist = this.bfsFrom(playerCell.x, playerCell.z);
    let floors = 0, reached = 0;
    for (let z = 1; z < this.rows - 1; z++) {
      for (let x = 1; x < this.cols - 1; x++) {
        if (this.cellAt(x, z) === FLOOR) {
          floors++;
          if (dist[this.idx(x, z)] >= 0) reached++;
        }
      }
    }
    return floors ? Math.round((reached / floors) * 100) : 0;
  }

  dispose() {
    this.scene.remove(this.group);
    const seenGeo = new Set();
    const seenMat = new Set();
    this.group.traverse((o) => {
      // Sprites in three.js all share one module-level BufferGeometry; disposing it
      // would corrupt every other sprite in the game.
      if (o.isMesh) {
        if (o.geometry && !seenGeo.has(o.geometry) && !this.disposables.includes(o.geometry)) {
          seenGeo.add(o.geometry);
          o.geometry.dispose();
        }
      }
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of mats) {
          if (mat && !seenMat.has(mat) && !this.disposables.includes(mat)) {
            seenMat.add(mat);
            mat.dispose();
          }
        }
      }
    });
    for (const d of this.disposables) {
      try { if (d && d.dispose) d.dispose(); } catch (err) { /* already released */ }
    }
    this.disposables.length = 0;
    this.blockRefs.clear();
    this.animated.length = 0;
  }
}

export { THEMES };
