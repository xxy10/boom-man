// Enemies: 5 archetypes plus a multi-phase boss, all procedurally modelled.
import * as THREE from 'three';
import { CELL } from './level.js';
import { addInkOutline } from './outline.js';

const _white = new THREE.Color(0xffffff);
const _tmp = new THREE.Color();
let TOON_RAMP = null;

const HP_COLORS = {
  slime: 0x74e06a, wisp: 0xb183ff, eye: 0xff4d5f, brute: 0xff8a3c, bomber: 0xffc04d
};

export const ENEMY_NAMES = {
  slime: '腐蚀软泥', wisp: '噬魂幽灵', eye: '凝视者', brute: '铁甲冲角', bomber: '爆破鬼才'
};

function mat(color, opts = {}) {
  return new THREE.MeshToonMaterial({
    gradientMap: TOON_RAMP,
    color,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    flatShading: opts.flat ?? false,
    side: opts.side ?? THREE.FrontSide
  });
}

function makeShadow(tex, size, opacity = 0.7) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.028;
  return m;
}

function makeHpBar() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 20;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthWrite: false, depthTest: false, opacity: 0.95
  }));
  sprite.scale.set(1.15, 0.18, 1);
  sprite.renderOrder = 15;
  return { canvas: c, tex, sprite, pct: 1 };
}

function drawHpBar(bar, pct, colorHex, elite) {
  const ctx = bar.canvas.getContext('2d');
  const W = bar.canvas.width, H = bar.canvas.height;
  ctx.clearRect(0, 0, W, H);
  // background
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.beginPath();
  ctx.roundRect(2, 4, W - 4, H - 8, 5);
  ctx.fill();
  ctx.strokeStyle = elite ? 'rgba(255,207,107,0.85)' : 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // fill
  const w = Math.max(0, (W - 10) * pct);
  if (w > 1) {
    const grd = ctx.createLinearGradient(5, 0, 5 + w, 0);
    grd.addColorStop(0, '#ff5a6e');
    grd.addColorStop(0.5, '#ff8a5c');
    grd.addColorStop(1, '#ffd06b');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.roundRect(5, 7, w, H - 14, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(6, 8, Math.max(0, w - 2), 2.5);
  }
  bar.tex.needsUpdate = true;
  bar.sprite.material.color.setHex(colorHex);
}

// ═════════════════════════════════════════════════════════════════════════════
export class Enemy {
  constructor(game, kind, cell, opts = {}) {
    this.game = game;
    this.level = game.level;
    this.kind = kind;
    this.elite = !!opts.elite;
    this.cell = { x: cell.x, z: cell.z };
    this.pos = this.level.cellToWorld(cell.x, cell.z, 0);
    this.moving = false;
    this.moveT = 0;
    this.fromCell = { ...this.cell };
    this.toCell = { ...this.cell };
    this.speedBase = opts.speed ?? 2.6;
    this.speed = this.speedBase;
    this.spawnT = opts.instant ? 0 : 0.55;
    this.dead = false;
    this.deathT = 0;
    this.flash = 0;
    this.flashMats = [];
    this.aiTimer = 0.2 + Math.random() * 0.4;
    this.wanderTimer = 0;
    this.state = 'idle';
    this.stateT = 0;
    this.cooldown = 1 + Math.random() * 1.5;
    this.facing = 0;
    this.contactDamage = 1;
    this.radius = 0.75;
    this.dropTable = null;
    this.timeOffset = Math.random() * 10;
    this.hpScale = (1 + Math.max(0, (game.floor - 1)) * 0.06) * (game.enemyHpMult || 1);
    this.slowFactor = 1 - Math.min(0.45, game.player ? game.player.stats.slow : 0);

    this.root = new THREE.Group();
    this.visual = new THREE.Group();
    this.root.add(this.visual);
    game.scene.add(this.root);
    TOON_RAMP = game.textures.toon;

    this.shadow = makeShadow(game.textures.shadow, 1.25, 0.62);
    this.root.add(this.shadow);

    this.hpBar = makeHpBar();
    this.hpBar.sprite.position.y = 1.9;
    this.root.add(this.hpBar.sprite);

    if (this.elite) {
      const aura = new THREE.Sprite(new THREE.SpriteMaterial({
        map: game.textures.glow, color: 0xffcf6b, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      aura.scale.setScalar(2.6);
      aura.position.y = 0.8;
      this.root.add(aura);
      this.aura = aura;
    }

    this.build();
    this.outlineMat = addInkOutline(this.visual, 0x0a0814, 1.045);
    this.configureStats();
    if (this.elite) {
      this.visual.scale.multiplyScalar(1.25);
      this.hpBar.sprite.scale.multiplyScalar(1.2);
    }

    this.root.position.copy(this.pos);
    if (!opts.instant) {
      this.visual.scale.setScalar(0.01 * (this.elite ? 1.25 : 1));
      this.game.fx.shockwave(this.pos, 0xff6a6a, 1.6, 0.05);
    }
    this.updateHpBar();
  }

  configureStats() {
    const hpBase = { slime: 1, wisp: 2, eye: 2, brute: 4, bomber: 2 }[this.kind] || 1;
    let hp = Math.round(hpBase * this.hpScale * (this.elite ? 2 : 1));
    this.maxHp = this.hp = Math.max(1, hp);
    const sp = { slime: 2.5, wisp: 3.5, eye: 0, brute: 2.7, bomber: 3.0 }[this.kind] || 2.5;
    this.speed = sp * (this.elite ? 1.08 : 1) * this.slowFactor * (this.game.enemySpeedMult || 1);
    this.contactDamage = { slime: 1, wisp: 1, eye: 1, brute: 2, bomber: 1 }[this.kind] || 1;
    this.radius = { slime: 0.72, wisp: 0.75, eye: 0.78, brute: 1.05, bomber: 0.75 }[this.kind] || 0.75;
    this.color = HP_COLORS[this.kind];
    this.hpBar.sprite.position.y = this.kind === 'eye' ? 2.05 : 1.9;
  }

  build() {
    const g = this.visual;
    const tex = this.game.textures;
    const add = (mesh) => { mesh.castShadow = true; g.add(mesh); return mesh; };
    const reg = (m) => {
      this.flashMats.push({ m, em: m.emissive ? m.emissive.clone() : new THREE.Color(0), ei: m.emissiveIntensity });
      this.mats = this.mats || [];
      this.mats.push(m);
      return m;
    };

    if (this.kind === 'slime') {
      const bodyMat = reg(mat(0x7ef05a, { roughness: 0.22, emissive: 0x2a7a18, emissiveIntensity: 0.6 }));
      this.body = add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 16), bodyMat));
      this.body.position.y = 0.58;
      this.body.scale.set(1, 0.82, 1);
      const coreMat = reg(mat(0x2c7a24, { roughness: 0.3, emissive: 0x9dff5a, emissiveIntensity: 0.5 }));
      const core = add(new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), coreMat));
      core.position.set(0, 0.5, 0.12);
      for (const s of [-1, 1]) {
        const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), reg(mat(0xf3ffe8, { roughness: 0.3 }))));
        eye.position.set(s * 0.21, 0.76, 0.47);
        const pupil = add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), reg(mat(0x0a1408))));
        pupil.position.set(s * 0.21, 0.77, 0.57);
      }
      // drips
      for (let i = 0; i < 3; i++) {
        const d = add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), bodyMat));
        d.position.set((i - 1) * 0.24, 0.22 + Math.random() * 0.08, 0.36 + Math.random() * 0.1);
      }
      this.animScale = 1;
      this.baseY = 0;
    } else if (this.kind === 'wisp') {
      const bodyMat = reg(mat(0x9b66ff, { roughness: 0.25, emissive: 0x6a2fff, emissiveIntensity: 0.85, transparent: true, opacity: 0.9 }));
      const body = add(new THREE.Mesh(new THREE.SphereGeometry(0.4, 18, 14), bodyMat));
      body.position.y = 1.1;
      body.scale.set(1, 1.12, 1);
      const skirt = add(new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.72, 14, 1, true), reg(mat(0x7f4ce0, {
        roughness: 0.3, emissive: 0x5a20cc, emissiveIntensity: 0.6, transparent: true, opacity: 0.75, side: THREE.DoubleSide
      }))));
      skirt.position.y = 0.68;
      skirt.rotation.x = Math.PI;
      this.skirt = skirt;
      for (const s of [-1, 1]) {
        const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), reg(mat(0xffffff, { emissive: 0xd8f6ff, emissiveIntensity: 2.2 }))));
        eye.position.set(s * 0.15, 1.17, 0.33);
      }
      // candle flame
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex.flame, color: 0xc9a0ff, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      flame.scale.setScalar(0.55);
      flame.position.y = 1.68;
      this.root.add(flame);
      this.flame = flame;
      this.baseY = 0;
    } else if (this.kind === 'eye') {
      const shell = add(new THREE.Mesh(new THREE.SphereGeometry(0.52, 22, 18), reg(mat(0xf2e9d8, { roughness: 0.35, metalness: 0.1 }))));
      shell.position.y = 1.18;
      shell.scale.set(1, 1, 0.94);
      this.shell = shell;
      const iris = add(new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), reg(mat(0xa81020, { emissive: 0xff2538, emissiveIntensity: 1.4, roughness: 0.25 }))));
      iris.position.set(0, 1.18, 0.42);
      this.iris = iris;
      const pupil = add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), reg(mat(0x080205))));
      pupil.position.set(0, 1.18, 0.6);
      this.pupil = pupil;
      const ring = add(new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.045, 6, 32), reg(mat(0x3a3f4a, { metalness: 0.8, roughness: 0.3, emissive: 0x552030, emissiveIntensity: 0.5 }))));
      ring.position.y = 1.18;
      ring.rotation.x = Math.PI / 2.3;
      this.ring = ring;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const spike = add(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.26, 5), reg(mat(0x2c3038, { metalness: 0.7, roughness: 0.4 }))));
        spike.position.set(Math.cos(a) * 0.52, 1.18 + Math.sin(a) * 0.52, 0);
        spike.rotation.z = -a + Math.PI / 2;
        this.visual.add(spike);
      }
      this.baseY = 0;
    } else if (this.kind === 'brute') {
      const armor = reg(mat(0x7a3025, { roughness: 0.42, metalness: 0.45 }));
      const darkArmor = reg(mat(0x3a2620, { roughness: 0.6, metalness: 0.4 }));
      const body = add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12), armor));
      body.position.y = 0.62;
      body.scale.set(1.12, 0.84, 1.05);
      const shell = add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI / 1.8), darkArmor));
      shell.position.y = 0.9;
      shell.scale.set(1.2, 0.85, 1.1);
      const horn = add(new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.52, 6), reg(mat(0xd8c8a8, { roughness: 0.5 }))));
      horn.position.set(0, 0.72, 0.65);
      horn.rotation.x = Math.PI / 2.2;
      this.horn = horn;
      for (const s of [-1, 1]) {
        const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), reg(mat(0xffe9a0, { emissive: 0xffb020, emissiveIntensity: 2.4 }))));
        eye.position.set(s * 0.2, 0.72, 0.56);
        for (let l = 0; l < 2; l++) {
          const leg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.16, 4, 6), darkArmor));
          leg.position.set(s * (0.34 + l * 0.16), 0.22, -0.15 + l * 0.32);
          leg.rotation.z = s * 0.4;
        }
      }
      // back spikes
      for (let i = 0; i < 3; i++) {
        const sp = add(new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 5), darkArmor));
        sp.position.set(0, 1.02, -0.32 - i * 0.12);
        sp.rotation.x = -0.5 - i * 0.12;
      }
      this.baseY = 0;
    } else if (this.kind === 'bomber') {
      const bodyMat = reg(mat(0xd87c33, { roughness: 0.5, metalness: 0.15 }));
      const dark = reg(mat(0x241f1c, { roughness: 0.6, metalness: 0.5 }));
      const body = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.24, 6, 12), bodyMat));
      body.position.y = 0.78;
      const head = add(new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), reg(mat(0xefc9a0, { roughness: 0.6 }))));
      head.position.y = 1.2;
      const helmet = add(new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), dark));
      helmet.position.y = 1.22;
      for (const s of [-1, 1]) {
        const goggle = add(new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.06, 10), reg(mat(0xffe9a0, { emissive: 0xffb020, emissiveIntensity: 1.2, metalness: 0.5 }))));
        goggle.rotation.x = Math.PI / 2;
        goggle.position.set(s * 0.1, 1.23, 0.22);
        const leg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.15, 4, 8), dark));
        leg.position.set(s * 0.16, 0.3, 0);
      }
      const pack = add(new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), dark));
      pack.position.set(0, 0.85, -0.35);
      const fuse = add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 5), reg(mat(0x8a6a4a))));
      fuse.position.set(0, 1.13, -0.35);
      const spark = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex.glow, color: 0xff9a3c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
      }));
      spark.scale.setScalar(0.35);
      spark.position.set(0, 1.26, -0.35);
      this.root.add(spark);
      this.spark = spark;
      this.baseY = 0;
    }

    this.hpBar.sprite.visible = false;
  }

  updateHpBar() {
    const pct = Math.max(0, this.hp / this.maxHp);
    if (this.hp < this.maxHp || this.elite) {
      this.hpBar.sprite.visible = true;
      drawHpBar(this.hpBar, pct, this.color, this.elite);
    }
  }

  canStep(x, z) {
    if (!this.level.isWalkable(x, z)) return false;
    if (this.game.bombs.bombAt(x, z)) return false;
    return true;
  }

  startStep(nx, nz, speedOverride) {
    if (!this.canStep(nx, nz)) return false;
    this.fromCell = { ...this.cell };
    this.toCell = { x: nx, z: nz };
    this.moving = true;
    this.moveT = 0;
    this.currentSpeed = speedOverride ?? this.speed;
    const dx = nx - this.cell.x, dz = nz - this.cell.z;
    this.facing = Math.atan2(dx, dz);
    return true;
  }

  updateMovement(dt) {
    if (!this.moving) return;
    this.moveT += (dt * (this.currentSpeed || this.speed)) / CELL;
    if (this.moveT >= 1) {
      this.cell = { ...this.toCell };
      this.pos.copy(this.level.cellToWorld(this.cell.x, this.cell.z, 0));
      this.moving = false;
      this.moveT = 0;
      this.onArrive();
    } else {
      const a = this.level.cellToWorld(this.fromCell.x, this.fromCell.z, 0);
      const b = this.level.cellToWorld(this.toCell.x, this.toCell.z, 0);
      this.pos.lerpVectors(a, b, this.moveT);
    }
  }

  onArrive() {}

  wander() {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const options = dirs.filter(([dx, dz]) => this.canStep(this.cell.x + dx, this.cell.z + dz));
    if (!options.length) return false;
    const d = options[Math.floor(Math.random() * options.length)];
    return this.startStep(this.cell.x + d[0], this.cell.z + d[1]);
  }

  chaseDownhill(field) {
    if (!field) return false;
    const here = field[this.level.idx(this.cell.x, this.cell.z)];
    if (here < 0) return this.wander();
    let best = null, bestD = here;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = this.cell.x + dx, nz = this.cell.z + dz;
      if (!this.canStep(nx, nz)) continue;
      const d = field[this.level.idx(nx, nz)];
      if (d >= 0 && d < bestD) { bestD = d; best = [nx, nz]; }
    }
    if (best) return this.startStep(best[0], best[1]);
    // fall back to random wandering if the direct route is blocked by a bomb
    return false;
  }

  hasLineOfSight(maxRange) {
    const p = this.game.player;
    if (!p) return false;
    const dx = p.cell.x - this.cell.x, dz = p.cell.z - this.cell.z;
    if (dx !== 0 && dz !== 0) return false;
    const dist = Math.abs(dx) + Math.abs(dz);
    if (dist === 0 || dist > maxRange) return false;
    const sx = Math.sign(dx), sz = Math.sign(dz);
    for (let i = 1; i <= dist; i++) {
      const x = this.cell.x + sx * i, z = this.cell.z + sz * i;
      if (this.level.isSolid(x, z)) return false;
    }
    return true;
  }

  update(dt, time) {
    if (this.dead) {
      this.deathT -= dt;
      const k = Math.max(0, this.deathT / 0.28);
      this.visual.scale.setScalar((this.elite ? 1.25 : 1) * k);
      this.root.rotation.y += dt * 8;
      if (this.deathT <= 0) this.root.visible = false;
      return;
    }
    if (this.spawnT > 0) {
      this.spawnT -= dt;
      const t = 1 - Math.max(0, this.spawnT) / 0.55;
      const s = Math.sin(t * Math.PI * 0.5);
      this.visual.scale.setScalar((this.elite ? 1.25 : 1) * (0.01 + 0.99 * s));
      this.root.position.copy(this.pos);
      return;
    }

    this.cooldown -= dt;
    this.flash = Math.max(0, this.flash - dt);
    this.updateMovement(dt);
    this.updateAI(dt, time);

    // visuals
    this.root.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.root.rotation.y = this.lerpAngle(this.root.rotation.y, this.facing, dt * 8);
    if (this.elite) this.aura.material.opacity = 0.35 + Math.sin(time * 3 + this.timeOffset) * 0.15;
    this.animate(time);
    if (this.flash > 0) {
      const k = this.flash / 0.16;
      for (const fm of this.flashMats) {
        if (!fm.m.emissive) continue;
        fm.m.emissive.copy(fm.em).lerp(_white, Math.min(1, k) * 0.85);
        fm.m.emissiveIntensity = fm.ei + k * 1.6;
      }
    }
    if (this.kind === 'wisp' && this.flame) {
      this.flame.material.opacity = 0.6 + Math.sin(time * 12 + this.timeOffset) * 0.25;
    }
    if (this.kind === 'bomber' && this.spark) {
      this.spark.material.opacity = 0.6 + Math.sin(time * 16) * 0.3;
    }
  }

  lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * Math.min(1, t);
  }

  animate(time) {
    const t = time + this.timeOffset;
    if (this.kind === 'slime') {
      const b = 1 + Math.sin(t * 5.2) * 0.07;
      this.body.scale.set(1 / Math.sqrt(b), 0.82 * b, 1 / Math.sqrt(b));
      this.body.position.y = 0.58 * b;
      this.visual.position.y = Math.abs(Math.sin(t * 2.6)) * 0.04;
    } else if (this.kind === 'wisp') {
      this.visual.position.y = Math.sin(t * 2.1) * 0.14 + 0.06;
      this.skirt.rotation.y = Math.sin(t * 1.7) * 0.3;
      this.skirt.scale.x = 1 + Math.sin(t * 3.4) * 0.06;
    } else if (this.kind === 'eye') {
      this.visual.position.y = Math.sin(t * 1.5) * 0.07;
      this.ring.rotation.z += 0.006;
      const p = this.game.player;
      if (p) {
        const dx = p.pos.x - this.pos.x, dz = p.pos.z - this.pos.z;
        const target = Math.atan2(dx, dz);
        this.root.rotation.y = this.lerpAngle(this.root.rotation.y, target, 0.06);
      }
      if (this.state === 'charge') {
        const k = 1 - Math.max(0, this.stateT) / 0.5;
        this.iris.scale.setScalar(1 + k * 0.6);
        this.iris.material.emissiveIntensity = 1.4 + k * 3.5;
        this.visual.position.x = (Math.random() - 0.5) * 0.05 * k;
      } else {
        this.iris.scale.setScalar(1);
        this.iris.material.emissiveIntensity = 1.4;
      }
    } else if (this.kind === 'brute') {
      this.visual.position.y = Math.abs(Math.sin(t * 4.5)) * 0.03;
      if (this.state === 'telegraph') {
        const k = 1 - Math.max(0, this.stateT) / 0.7;
        this.visual.position.x = (Math.random() - 0.5) * 0.12 * k;
        this.visual.position.z = (Math.random() - 0.5) * 0.12 * k;
        for (const fm of this.flashMats) {
          if (fm.m === this.mats[0]) {
            fm.m.emissive.setHex(0xff3010);
            fm.m.emissiveIntensity = 0.4 + k * 2.5;
          }
        }
      } else {
        this.visual.position.x *= 0.8;
        this.visual.position.z *= 0.8;
        this.mats[0].emissive.setHex(0x1a0500);
        this.mats[0].emissiveIntensity = 0.4;
      }
    } else if (this.kind === 'bomber') {
      this.visual.position.y = Math.abs(Math.sin(t * 5)) * 0.04;
    }
    this.shadow.scale.setScalar(1 - Math.min(0.2, this.visual.position.y));
    this.hpBar.sprite.position.y = (this.kind === 'eye' ? 2.05 : 1.9) + this.visual.position.y;
  }

  updateAI(dt, time) {
    // overridden
  }

  hit(dmg, source) {
    if (this.dead || this.spawnT > 0) return;
    this.hp -= dmg;
    this.flash = 0.16;
    this.updateHpBar();
    if (this.hp <= 0) this.die(source);
  }

  die(source) {
    if (this.dead) return;
    this.dead = true;
    this.deathT = 0.28;
    this.hpBar.sprite.visible = false;
    this.game.onEnemyKilled(this, source);
  }

  dispose() {
    this.game.scene.remove(this.root);
    this.dead = true;
    const seen = new Set();
    this.root.traverse((o) => {
      // Never dispose sprite geometry: it is shared by every sprite in three.js.
      if (o.isMesh && o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
      if (o.material) {
        const arr = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of arr) if (m && !seen.has(m)) { seen.add(m); m.dispose(); }
      }
    });
    try {
      if (this.hpBar) {
        this.hpBar.tex.dispose();
        this.hpBar.sprite.material.dispose();
      }
    } catch (err) { /* already released */ }
  }
}

// ═════════════════════════════════════════════════════════════════════════════
export class Slime extends Enemy {
  constructor(game, cell, opts) { super(game, 'slime', cell, opts); }
  updateAI(dt, time) {
    if (this.moving) return;
    this.aiTimer -= dt;
    if (this.aiTimer > 0) return;
    this.aiTimer = 0.55 + Math.random() * 0.7;
    const p = this.game.player;
    const dist = p ? Math.abs(p.cell.x - this.cell.x) + Math.abs(p.cell.z - this.cell.z) : 99;
    if (p && dist <= 7 && Math.random() < 0.5) {
      this.chaseDownhill(this.game.navDist);
    } else {
      this.wander();
    }
  }
}

export class Wisp extends Enemy {
  constructor(game, cell, opts) { super(game, 'wisp', cell, opts); }
  updateAI(dt, time) {
    if (this.moving) return;
    this.aiTimer -= dt;
    if (this.aiTimer > 0) return;
    this.aiTimer = 0.36 + Math.random() * 0.24;
    const p = this.game.player;
    const dist = p ? Math.abs(p.cell.x - this.cell.x) + Math.abs(p.cell.z - this.cell.z) : 99;
    if (p && dist <= 14) {
      if (!this.chaseDownhill(this.game.navDist)) this.wander();
    } else {
      this.wander();
    }
  }
}

export class Eye extends Enemy {
  constructor(game, cell, opts) { super(game, 'eye', cell, opts); }
  updateAI(dt, time) {
    this.cooldown -= 0;
    if (this.state === 'charge') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        this.fire();
        this.state = 'idle';
        this.cooldown = Math.max(1.15, 2.1 - this.game.floor * 0.06);
      }
      return;
    }
    if (this.cooldown <= 0 && this.hasLineOfSight(11)) {
      this.state = 'charge';
      this.stateT = 0.5;
      this.game.audio.play('shoot', { pan: this.pan() });
    }
  }
  fire() {
    const p = this.game.player;
    if (!p) return;
    const from = this.pos.clone();
    from.y = 1.18;
    const to = p.pos.clone();
    to.y = 0.7;
    const dir = to.sub(from).normalize();
    this.game.spawnProjectile(from, dir, {
      speed: 7.5 + this.game.floor * 0.12, damage: 1, color: 0xff4d5f, size: 0.19, owner: 'enemy'
    });
    this.game.audio.play('bossShoot', { pan: this.pan() });
  }
  pan() {
    const p = this.game.player;
    if (!p) return 0;
    return Math.max(-0.7, Math.min(0.7, (this.pos.x - p.pos.x) / 20));
  }
}

export class Brute extends Enemy {
  constructor(game, cell, opts) {
    super(game, 'brute', cell, opts);
    this.state = 'idle';
    this.dashSteps = 0;
    this.cooldown = 1.5 + Math.random();
  }
  updateAI(dt, time) {
    if (this.state === 'telegraph') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        this.state = 'dash';
        this.dashSteps = 6;
        this.cooldown = 3.2;
        this.game.audio.play('dash', { pan: 0 });
        this.game.fx.shake(0.18);
        this.currentSpeed = 17;
        const p = this.game.player;
        if (p) {
          const dx = p.cell.x - this.cell.x, dz = p.cell.z - this.cell.z;
          if (Math.abs(dx) > Math.abs(dz)) this.facing = Math.atan2(Math.sign(dx), 0);
          else this.facing = Math.atan2(0, Math.sign(dz));
        }
        const dirX = Math.abs(Math.cos(this.root.rotation.y)) > Math.abs(Math.sin(this.root.rotation.y)) ? Math.sign(Math.sin(this.root.rotation.y) || Math.cos(this.root.rotation.y)) : 0;
        // simply dash along the axis with clear line
        const p2 = this.game.player;
        if (p2) {
          const ddx = p2.cell.x - this.cell.x, ddz = p2.cell.z - this.cell.z;
          if (Math.abs(ddx) >= Math.abs(ddz)) this.dashDir = { x: Math.sign(ddx) || 1, z: 0 };
          else this.dashDir = { x: 0, z: Math.sign(ddz) || 1 };
        } else this.dashDir = { x: 1, z: 0 };
        this.dashTryStep();
      }
      return;
    }
    if (this.state === 'dash') {
      if (!this.moving) {
        this.dashSteps--;
        if (this.dashSteps <= 0) {
          this.state = 'idle';
          this.currentSpeed = this.speed;
          this.cooldown = 2.4;
        } else if (!this.dashTryStep()) {
          this.state = 'idle';
          this.currentSpeed = this.speed;
          this.cooldown = 1.6;
          this.game.fx.shake(0.12);
        }
      }
      return;
    }
    if (this.moving) return;
    if (this.cooldown <= 0 && this.hasLineOfSight(8)) {
      this.state = 'telegraph';
      this.stateT = 0.7;
      this.game.audio.play('charge', { pan: 0 });
      return;
    }
    this.aiTimer -= dt;
    if (this.aiTimer <= 0) {
      this.aiTimer = 0.5 + Math.random() * 0.35;
      const p = this.game.player;
      const dist = p ? Math.abs(p.cell.x - this.cell.x) + Math.abs(p.cell.z - this.cell.z) : 99;
      if (p && dist < 14) this.chaseDownhill(this.game.navDist);
      else this.wander();
    }
  }
  dashTryStep() {
    const d = this.dashDir || { x: 1, z: 0 };
    if (this.startStep(this.cell.x + d.x, this.cell.z + d.z, 17)) {
      this.currentSpeed = 17;
      return true;
    }
    // try to break the block in the way with a headbutt
    const nx = this.cell.x + d.x, nz = this.cell.z + d.z;
    if (this.level.isBlock(nx, nz)) {
      this.game.destroyBlockAt(nx, nz, 'brute');
    }
    return false;
  }
}

export class Bomber extends Enemy {
  constructor(game, cell, opts) {
    super(game, 'bomber', cell, opts);
    this.cooldown = 2.5;
    this.fleeing = 0;
  }
  updateAI(dt, time) {
    if (this.moving) return;
    const p = this.game.player;
    if (!p) return;
    const dist = Math.abs(p.cell.x - this.cell.x) + Math.abs(p.cell.z - this.cell.z);
    if (this.fleeing > 0) {
      this.fleeing -= 1;
      // step away from the player
      const dx = Math.sign(this.cell.x - p.cell.x), dz = Math.sign(this.cell.z - p.cell.z);
      const opts = [];
      if (dx) opts.push([dx, 0]);
      if (dz) opts.push([0, dz]);
      for (const [ox, oz] of opts) {
        if (this.startStep(this.cell.x + ox, this.cell.z + oz)) return;
      }
      if (this.wander()) return;
      return;
    }
    if (this.cooldown <= 0 && dist <= 3 && !this.game.bombs.bombAt(this.cell.x, this.cell.z)) {
      this.game.placeEnemyBomb(this.cell, this);
      this.cooldown = 4.4;
      this.fleeing = 3;
      this.game.audio.play('place', { pan: 0 });
      return;
    }
    this.aiTimer -= dt;
    if (this.aiTimer > 0) return;
    this.aiTimer = 0.4 + Math.random() * 0.3;
    if (dist <= 9) this.chaseDownhill(this.game.navDist);
    else this.wander();
  }
}

// ═════════════════════════════════════════════════════════════════════════════
export class Boss extends Enemy {
  constructor(game, cell) {
    super(game, 'boss', cell, { instant: true });
    this.isBoss = true;
    this.state = 'idle';
    this.stateT = 0;
    this.attackCd = 2.6;
    this.pending = null;
    this.phase = 1;
    this.maxHp = Math.round(16 + game.floor * 1.5);
    this.hp = this.maxHp;
    this.radius = 1.9;
    this.contactDamage = 2;
    this.visual.scale.setScalar(1.35);
    this.baseName = `${game.theme.name}守卫`;
    this.name = ['深渊魔像', '霜心守卫', '熔岩暴君', '圣所守望者', '虚空行者'][THEME_INDEX(game.theme.key)] || '深渊魔像';
    this.hpBar.sprite.visible = false;
    this.spawnT = 0;
    this.speed = 0;
    this.velocity = new THREE.Vector3();
    game.ui.showBoss(this);
    this.game.audio.play('boss');
    this.game.fx.shockwave(this.pos, 0xff5a6e, 8, 0.7);
    this.game.fx.shake(0.6);
  }

  configureStats() {
    // handled in constructor after super
    this.color = 0xff5a6e;
    this.elite = false;
  }

  build() {
    const g = this.visual;
    const accent = this.game.theme.accent;
    const reg = (m) => {
      this.flashMats.push({ m, em: m.emissive ? m.emissive.clone() : new THREE.Color(0), ei: m.emissiveIntensity });
      this.mats = this.mats || [];
      this.mats.push(m);
      return m;
    };
    const darkMetal = reg(mat(0x2a2430, { roughness: 0.4, metalness: 0.75, flat: true }));
    const medium = reg(mat(0x514150, { roughness: 0.45, metalness: 0.6, flat: true }));
    const coreMat = reg(mat(0x3a0f10, { emissive: accent, emissiveIntensity: 2.2, roughness: 0.2, metalness: 0.4 }));

    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.02, 1), darkMetal);
    shell.position.y = 1.65;
    shell.castShadow = true;
    g.add(shell);
    this.shell = shell;

    const core = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 16), coreMat);
    core.position.y = 1.65;
    g.add(core);
    this.core = core;

    const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.game.textures.glow, color: accent, transparent: true, opacity: 0.65,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    coreGlow.scale.setScalar(3.4);
    coreGlow.position.y = 1.65;
    g.add(coreGlow);
    this.coreGlow = coreGlow;

    // orbiting rings
    this.rings = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.28 + i * 0.16, 0.05, 6, 44), medium);
      ring.position.y = 1.65;
      ring.rotation.x = Math.PI / 2.4 + i * 0.5;
      ring.rotation.y = i * 0.7;
      ring.castShadow = true;
      g.add(ring);
      this.rings.push(ring);
    }
    // spikes
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.62, 5), darkMetal);
      spike.position.set(Math.cos(a) * 1.02, 1.65 + Math.sin(a) * 0.42, Math.sin(a * 1.7) * 0.55);
      spike.rotation.z = -a;
      spike.rotation.x = Math.sin(a) * 0.5;
      spike.castShadow = true;
      g.add(spike);
    }
    // eyes
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), reg(mat(0xff2030, { emissive: 0xff2030, emissiveIntensity: 2.6 })));
      eye.position.set(Math.cos(a) * 0.72, 1.65 + Math.sin(a) * 0.5, 0.72);
      g.add(eye);
    }
    // satellite shards
    this.satellites = [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), medium);
      s.castShadow = true;
      g.add(s);
      this.satellites.push({ mesh: s, a: (i / 4) * Math.PI * 2, r: 1.9, y: 1.4 + (i % 2) * 0.5 });
    }
    this.shadow.scale.set(2.2, 2.2, 1);
    this.shadow.material.opacity = 0.55;
    this.baseY = 0;
  }

  update(dt, time) {
    if (this.dead) {
      this.deathT -= dt;
      this.visual.rotation.y += dt * 4;
      const k = Math.max(0, this.deathT / 0.9);
      this.visual.scale.setScalar(1 + (1 - k) * 0.6);
      this.coreGlow.material.opacity = k;
      if (this.deathT <= 0) this.root.visible = false;
      return;
    }
    this.flash = Math.max(0, this.flash - dt);
    this.updateBoss(dt, time);
    this.animate(time);
    this.root.position.set(this.pos.x, this.pos.y, this.pos.z);
    if (this.flash > 0) {
      const k = this.flash / 0.16;
      for (const fm of this.flashMats) {
        if (!fm.m.emissive) continue;
        fm.m.emissive.copy(fm.em).lerp(_white, Math.min(1, k) * 0.8);
        fm.m.emissiveIntensity = fm.ei + k * 1.5;
      }
    }
  }

  animate(time) {
    const t = time;
    this.visual.position.y = Math.sin(t * 1.3) * 0.12;
    this.shell.rotation.y += 0.0025;
    this.rings.forEach((r, i) => {
      r.rotation.z += (i % 2 ? -1 : 1) * 0.005 * (1 + i * 0.3);
      r.rotation.y += 0.003;
    });
    this.core.scale.setScalar(1 + Math.sin(t * 3.4) * 0.07);
    this.coreGlow.scale.setScalar(3.2 + Math.sin(t * 3.4) * 0.5);
    this.satellites.forEach((s, i) => {
      const a = s.a + t * 0.5;
      s.mesh.position.set(Math.cos(a) * s.r, s.y + Math.sin(t * 1.7 + i) * 0.25, Math.sin(a) * s.r);
      s.mesh.rotation.x = t * 0.8 + i;
      s.mesh.rotation.y = t * 1.1;
    });
    if (this.state === 'telegraph') {
      const pulse = 1 + Math.sin(t * 26) * 0.12;
      this.core.scale.multiplyScalar(pulse);
      this.coreGlow.material.opacity = 0.9;
    } else {
      this.coreGlow.material.opacity = 0.6;
    }
    if (this.phase === 2) {
      this.coreGlow.material.color.setHex(0xff4a5a);
    }
  }

  updateBoss(dt, time) {
    const p = this.game.player;
    if (!p) return;
    // phase transition
    if (this.phase === 1 && this.hp <= this.maxHp * 0.5) {
      this.phase = 2;
      this.attackCd = Math.min(this.attackCd, 1.4);
      this.game.ui.toast('首领进入狂暴状态！', 'red');
      this.game.fx.shockwave(this.pos, 0xff3050, 8, 0.8);
      this.game.audio.play('boss');
      this.game.fx.shake(0.5);
      for (let i = 0; i < 20; i++) {
        this.game.fx.sparks.spawn({
          pos: this.pos.clone().setY(1.6), speed: 6, life: 0.8, size: 0.5, sizeEnd: 0.02,
          colorA: new THREE.Color(0xffffff), colorB: new THREE.Color(0xff2040), gravity: -1, drag: 1.5
        });
      }
    }

    if (this.state === 'telegraph') {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        const wasCharge = this.pending === 'charge';
        this.executeAttack(this.pending);
        this.pending = null;
        if (!wasCharge) {
          this.state = 'idle';
          this.attackCd = (this.phase === 2 ? 2.0 : 2.9) + Math.random() * 0.8;
        }
      }
      return;
    }
    if (this.state === 'charge') {
      this.stateT -= dt;
      const speed = 11;
      const dir = this.chargeDir;
      const nx = this.pos.x + dir.x * speed * dt;
      const nz = this.pos.z + dir.z * speed * dt;
      const c = this.level.worldToCell(nx, nz);
      if (this.game.bombs.bombAt(c.x, c.z)) {
        // bombs are solid: stop the charge instead of sliding through it
        this.state = 'idle';
        this.attackCd = 1.4;
      } else if (this.level.isWalkable(c.x, c.z) && c.x > 1 && c.z > 1 && c.x < this.level.cols - 2 && c.z < this.level.rows - 2) {
        this.pos.x = nx; this.pos.z = nz;
        this.cell = c;
      }
      if (Math.random() < 0.5) {
        this.game.fx.sparks.spawn({
          pos: this.pos.clone().setY(1.2), speed: 1.5, life: 0.4, size: 0.45, sizeEnd: 0.05,
          colorA: new THREE.Color(0xff5a3c), colorB: new THREE.Color(0x301010), gravity: -0.5, drag: 2
        });
      }
      if (this.stateT <= 0) {
        this.state = 'idle';
        this.attackCd = 1.6;
      }
      return;
    }

    this.attackCd -= dt;
    // drift toward the player slowly
    if (p && this.state === 'idle') {
      const toP = new THREE.Vector3(p.pos.x - this.pos.x, 0, p.pos.z - this.pos.z);
      const dist = toP.length();
      if (dist > 4.5) {
        toP.normalize();
        const nx = this.pos.x + toP.x * 1.35 * dt;
        const nz = this.pos.z + toP.z * 1.35 * dt;
        const c = this.level.worldToCell(nx, nz);
        if (this.level.isWalkable(c.x, c.z) && !this.level.isBlock(c.x, c.z) &&
            !this.game.bombs.bombAt(c.x, c.z)) {
          this.pos.x = nx; this.pos.z = nz;
          this.cell = c;
        }
      }
    }
    if (this.attackCd <= 0 && this.state === 'idle') {
      const roll = Math.random();
      let attack;
      if (roll < 0.38) attack = 'radial';
      else if (roll < 0.62) attack = 'summon';
      else if (roll < 0.85) attack = 'shockwave';
      else attack = 'charge';
      this.pending = attack;
      this.state = 'telegraph';
      this.stateT = attack === 'shockwave' ? 0.95 : attack === 'charge' ? 0.6 : 0.7;
      this.game.audio.play('charge', { pan: 0 });
      return;
    }
  }

  executeAttack(type) {
    const p = this.game.player;
    if (!p) return;
    if (type === 'radial') {
      const n = this.phase === 2 ? 16 : 12;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
        const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        const from = this.pos.clone();
        from.y = 1.5;
        dir.y = 0;
        this.game.spawnProjectile(from, dir, {
          speed: 6.4, damage: 1, color: 0xff4d5f, size: 0.24, owner: 'boss'
        });
      }
      this.game.audio.play('bossShoot');
      this.game.fx.shockwave(this.pos, 0xff4d5f, 5, 0.3);
    } else if (type === 'summon') {
      const spots = [];
      for (let r = 2; r <= 4 && spots.length < 2; r++) {
        for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
          const x = this.cell.x + dx, z = this.cell.z + dz;
          if (this.level.isWalkable(x, z) && !this.game.bombs.bombAt(x, z)) spots.push({ x, z });
        }
      }
      const kinds = ['slime', 'wisp', 'eye'];
      for (const s of spots.slice(0, this.phase === 2 ? 3 : 2)) {
        this.game.spawnEnemyAt(kinds[Math.floor(Math.random() * kinds.length)], s, { instant: false });
      }
      this.game.audio.play('portal');
      this.game.fx.shockwave(this.pos, 0xb28bff, 4, 0.2);
    } else if (type === 'shockwave') {
      this.game.fx.shockwave(this.pos, 0xffb04a, 9, 0.9);
      this.game.audio.play('explosion', { big: true });
      this.game.fx.shake(0.7);
      const dist = this.pos.distanceTo(p.pos);
      if (dist < 6.2) p.damage(2);
      // shatter nearby blocks
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) + Math.abs(dz) > 2.4) continue;
          const x = this.cell.x + dx, z = this.cell.z + dz;
          if (this.level.isBlock(x, z)) this.game.destroyBlockAt(x, z, 'boss');
        }
      }
    } else if (type === 'charge') {
      const dir = new THREE.Vector3(p.pos.x - this.pos.x, 0, p.pos.z - this.pos.z).normalize();
      this.chargeDir = dir;
      this.state = 'charge';
      this.stateT = 0.85;
      this.game.audio.play('dash');
      this.game.fx.shake(0.3);
    }
  }

  die(source) {
    if (this.dead) return;
    this.dead = true;
    this.deathT = 0.9;
    this.game.ui.hideBoss();
    this.game.onBossKilled(this);
  }

  updateHpBar() {}

  hit(dmg, source) {
    if (this.dead) return;
    this.hp -= dmg;
    this.flash = 0.16;
    this.game.ui.updateBossBar(this);
    if (this.hp <= 0) this.die(source);
  }
}

function THEME_INDEX(key) {
  return { crypt: 0, frost: 1, ember: 2, sanctum: 3, void: 4 }[key] ?? 0;
}

// ═════════════════════════════════════════════════════════════════════════════
export class Projectile {
  constructor(game, pos, dir, opts) {
    this.game = game;
    this.pos = pos.clone();
    this.dir = dir.clone().normalize();
    this.speed = opts.speed ?? 7;
    this.damage = opts.damage ?? 1;
    this.life = opts.life ?? 3.2;
    this.dead = false;
    this.emitT = 0;
    const color = opts.color ?? 0xff4d5f;
    const size = opts.size ?? 0.2;

    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(size, 12, 10),
      new THREE.MeshBasicMaterial({ color })
    );
    group.add(core);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: game.textures.glow, color, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    glow.scale.setScalar(size * 7);
    group.add(glow);
    group.position.copy(pos);
    game.scene.add(group);
    this.group = group;
    this.color = new THREE.Color(color);
    this.size = size;
    this.core = core;
    this.glow = glow;
  }

  update(dt) {
    if (this.dead) return;
    this.life -= dt;
    if (this.life <= 0) { this.kill(false); return; }
    this.pos.addScaledVector(this.dir, this.speed * dt);
    this.group.position.copy(this.pos);
    this.emitT -= dt;
    if (this.emitT <= 0) {
      this.emitT = 0.045;
      this.game.fx.sparks.spawn({
        pos: this.pos.clone(), speed: 0.6, life: 0.3, size: this.size * 1.4, sizeEnd: 0.02,
        colorA: this.color, colorB: new THREE.Color(0x220008), gravity: 0, drag: 3, alpha: 0.9
      });
    }
    const level = this.game.level;
    const c = level.worldToCell(this.pos.x, this.pos.z);
    if (!level.inBounds(c.x, c.z) || level.isSolid(c.x, c.z)) {
      this.kill(true);
      return;
    }
    const p = this.game.player;
    if (p && !p.dead) {
      const dx = this.pos.x - p.pos.x, dz = this.pos.z - p.pos.z;
      if (dx * dx + dz * dz < 0.55) {
        p.damage(this.damage);
        this.kill(true);
      }
    }
  }

  kill(impact) {
    if (this.dead) return;
    this.dead = true;
    if (impact) {
      this.game.fx.sparks.spawn({
        pos: this.pos.clone(), speed: 4, life: 0.35, size: 0.4, sizeEnd: 0.02,
        colorA: new THREE.Color(0xffffff), colorB: this.color, gravity: 2, drag: 2.5
      });
    }
    this.game.scene.remove(this.group);
    this.core.geometry.dispose();
    this.core.material.dispose();
    this.glow.material.dispose();
    this.game.removeProjectile(this);
  }
}
