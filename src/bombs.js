// Bombs: placement, fuse, kicking, chain explosions, lingering fire.
import * as THREE from 'three';
import { CELL } from './level.js';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class Bombs {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.fires = [];
    this.pendingChains = [];
    this.geo = new THREE.SphereGeometry(0.42, 20, 16);
    this.fuseGeo = new THREE.CylinderGeometry(0.026, 0.036, 0.34, 6);
    this.bandGeo = new THREE.TorusGeometry(0.43, 0.035, 6, 24);
    this.ringGeo = new THREE.TorusGeometry(0.62, 0.035, 6, 30);
    this.bodyMat = new THREE.MeshToonMaterial({
      gradientMap: game.textures.toon, color: 0x161b26,
      emissive: 0x0a0f18, emissiveIntensity: 0.6
    });
    this.bodyMatEnemy = new THREE.MeshToonMaterial({
      gradientMap: game.textures.toon, color: 0x2a161a,
      emissive: 0x3a0a0c, emissiveIntensity: 0.8
    });
    this.bandMat = new THREE.MeshToonMaterial({
      gradientMap: game.textures.toon, color: 0x5ee7ff, emissive: 0x5ee7ff, emissiveIntensity: 1.1
    });
    this.bandMatEnemy = new THREE.MeshToonMaterial({
      gradientMap: game.textures.toon, color: 0xff5a5a, emissive: 0xff3020, emissiveIntensity: 1.2
    });
    this.fuseMat = new THREE.MeshToonMaterial({
      gradientMap: game.textures.toon, color: 0xa88c66
    });
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x5ee7ff, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    this.ringMatEnemy = new THREE.MeshBasicMaterial({
      color: 0xff4030, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    this.fireTex = game.textures.flame;
    this.glowTex = game.textures.glow;
  }

  bombAt(x, z) {
    for (const b of this.list) {
      if (b.cell.x === x && b.cell.z === z) return b;
    }
    return null;
  }

  otherBombAt(x, z, exclude) {
    for (const b of this.list) {
      if (b !== exclude && b.cell.x === x && b.cell.z === z) return b;
    }
    return null;
  }

  countPlayerBombs() {
    let n = 0;
    for (const b of this.list) if (b.owner === 'player') n++;
    return n;
  }

  placePlayerBomb(cell, stats) {
    if (this.bombAt(cell.x, cell.z)) return false;
    if (this.countPlayerBombs() >= stats.bombs) return false;
    const fuseMult = this.game.floorFuseMult || 1;
    const bomb = {
      cell: { x: cell.x, z: cell.z },
      pos: this.game.level.cellToWorld(cell.x, cell.z, 0.46),
      owner: 'player',
      range: stats.blast,
      pierce: stats.pierce,
      damage: stats.damage,
      fuse: stats.remote ? 9999 : stats.fuse * fuseMult,
      maxFuse: Math.max(0.001, stats.remote ? 1 : stats.fuse * fuseMult),
      remote: stats.remote,
      fireTrail: stats.fireTrail,
      moving: false,
      moveT: 0,
      moveFrom: null,
      moveTo: null,
      moveDir: { x: 0, z: 0 },
      beepT: 0,
      pulse: Math.random() * 10,
      dead: false,
      mesh: null
    };
    this.buildMesh(bomb);
    this.list.push(bomb);
    return true;
  }

  placeEnemyBomb(cell, owner) {
    if (this.bombAt(cell.x, cell.z)) return false;
    const level = this.game.floor || 1;
    const bomb = {
      cell: { x: cell.x, z: cell.z },
      pos: this.game.level.cellToWorld(cell.x, cell.z, 0.46),
      owner: 'enemy',
      range: 1 + Math.min(2, Math.floor(level / 3)),
      pierce: false,
      damage: 1,
      fuse: 1.7,
      maxFuse: 1.7,
      remote: false,
      fireTrail: false,
      moving: false,
      moveT: 0,
      moveFrom: null,
      moveTo: null,
      moveDir: { x: 0, z: 0 },
      beepT: 0,
      pulse: Math.random() * 10,
      dead: false,
      mesh: null,
      enemyOwner: owner
    };
    this.buildMesh(bomb);
    this.list.push(bomb);
    return true;
  }

  buildMesh(bomb) {
    const g = new THREE.Group();
    const enemy = bomb.owner === 'enemy';
    const body = new THREE.Mesh(this.geo, enemy ? this.bodyMatEnemy : this.bodyMat);
    body.castShadow = true;
    body.position.y = 0;
    g.add(body);
    const highlight = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: enemy ? 0xff8a6a : 0xa8f4ff, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    highlight.scale.setScalar(0.55);
    highlight.position.set(-0.12, 0.12, 0.3);
    g.add(highlight);
    const band = new THREE.Mesh(this.bandGeo, enemy ? this.bandMatEnemy : this.bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.02;
    g.add(band);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.1, 8), this.fuseMat);
    cap.position.y = 0.42;
    g.add(cap);
    const fuse = new THREE.Mesh(this.fuseGeo, this.fuseMat);
    fuse.position.set(0.06, 0.58, 0);
    fuse.rotation.z = -0.5;
    g.add(fuse);
    const spark = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: enemy ? 0xff4a3a : 0xffc86a, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    spark.scale.setScalar(0.42);
    spark.position.set(0.17, 0.74, 0);
    g.add(spark);
    const ringMat = (enemy ? this.ringMatEnemy : this.ringMat).clone();
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.44;
    g.add(ring);
    g.position.copy(bomb.pos);
    this.game.scene.add(g);
    bomb.mesh = g;
    bomb.spark = spark;
    bomb.ring = ring;
    bomb.ringMat = ringMat;
    bomb.cap = cap;
    bomb.fuseMesh = fuse;
    bomb.body = body;
    bomb.disposables = [cap.geometry, highlight.material, spark.material, ringMat];
  }

  kick(x, z, dir) {
    const bomb = this.bombAt(x, z);
    if (!bomb || bomb.owner !== 'player' || bomb.moving) return false;
    const d = { x: Math.sign(dir.x), z: Math.sign(dir.z) };
    if (d.x === 0 && d.z === 0) return false;
    const nx = bomb.cell.x + d.x, nz = bomb.cell.z + d.z;
    if (this.game.level.isSolid(nx, nz) || this.otherBombAt(nx, nz, bomb)) return false;
    bomb.moving = true;
    bomb.moveDir = d;
    bomb.moveSpeed = 9.5;
    this.game.audio.play('kick');
    return true;
  }

  update(dt, time) {
    for (const bomb of [...this.list]) {
      if (bomb.dead) continue;
      // fuse
      if (!bomb.remote) {
        bomb.fuse -= dt;
        if (bomb.fuse <= 0) {
          this.detonate(bomb);
          continue;
        }
      }
      // beeping
      if (!bomb.remote) {
        bomb.beepT -= dt;
        const p = 1 - Math.max(0, bomb.fuse) / bomb.maxFuse;
        if (bomb.beepT <= 0) {
          bomb.beepT = Math.max(0.07, 0.5 - p * 0.4);
          const dist = this.game.player ? this.game.player.pos.distanceTo(bomb.pos) : 99;
          if (dist < 22) this.game.audio.play('beep', { pitch: 620 + p * 900, pan: this.panFor(bomb) });
        }
      }
      // moving (kicked) — continuous slide until an obstacle
      if (bomb.moving) {
        const step = (bomb.moveSpeed || 9.5) * dt;
        const nx = bomb.pos.x + bomb.moveDir.x * step;
        const nz = bomb.pos.z + bomb.moveDir.z * step;
        const c = this.game.level.worldToCell(nx, nz);
        const blocked = !this.game.level.inBounds(c.x, c.z) ||
          this.game.level.isSolid(c.x, c.z) ||
          this.otherBombAt(c.x, c.z, bomb);
        if (blocked) {
          bomb.moving = false;
          bomb.cell = this.game.level.worldToCell(bomb.pos.x, bomb.pos.z);
          bomb.pos.copy(this.game.level.cellToWorld(bomb.cell.x, bomb.cell.z, 0.46));
          bomb.mesh.position.copy(bomb.pos);
          this.game.fx.shake(0.05);
        } else {
          bomb.pos.x = nx;
          bomb.pos.z = nz;
          bomb.cell = c;
          bomb.mesh.position.copy(bomb.pos);
        }
      }
      // idle pulse
      const t = bomb.remote ? time * 3 : 1 - Math.max(0, bomb.fuse) / bomb.maxFuse;
      const rate = bomb.remote ? 7 : 6 + t * 22;
      const pulse = 1 + Math.sin(time * rate + bomb.pulse) * (0.035 + t * 0.06);
      bomb.mesh.scale.setScalar(pulse);
      bomb.ring.scale.setScalar(0.9 + Math.sin(time * rate + bomb.pulse) * 0.12 + t * 0.5);
      bomb.ringMat.opacity = bomb.remote ? 0.3 : 0.25 + t * 0.45;
      bomb.spark.scale.setScalar(0.34 + Math.sin(time * 20 + bomb.pulse) * 0.1);
      const bodyMat = bomb.owner === 'enemy' ? this.bodyMatEnemy : this.bodyMat;
      bodyMat.emissiveIntensity = 0.5 + Math.sin(time * (bomb.remote ? 4 : 4 + t * 20)) * 0.35 + t * 0.6;
    }

    // chain reactions
    for (const pc of [...this.pendingChains]) {
      pc.t -= dt;
      if (pc.t <= 0) {
        this.pendingChains.splice(this.pendingChains.indexOf(pc), 1);
        const b = this.list.find((x) => x === pc.bomb);
        if (b && !b.dead) this.detonate(b);
      }
    }

    // fires
    for (const f of [...this.fires]) {
      f.life -= dt;
      if (f.life <= 0) {
        this.game.scene.remove(f.group);
        f.sprites.forEach((s) => s.material.dispose());
        f.group.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
        this.fires.splice(this.fires.indexOf(f), 1);
        continue;
      }
      const k = Math.min(1, f.life / 0.5);
      for (let i = 0; i < f.sprites.length; i++) {
        const s = f.sprites[i];
        const flick = 0.8 + Math.sin(time * 14 + i * 3 + f.seed) * 0.2;
        s.scale.setScalar((0.95 + i * 0.15) * flick * Math.min(1, f.life * 2));
        s.material.opacity = k * 0.75;
      }
    }
  }

  panFor(bomb) {
    const p = this.game.player;
    if (!p) return 0;
    return Math.max(-0.6, Math.min(0.6, (bomb.pos.x - p.pos.x) / 24));
  }

  detonate(bomb) {
    if (bomb.dead) return;
    bomb.dead = true;
    const idx = this.list.indexOf(bomb);
    if (idx >= 0) this.list.splice(idx, 1);
    this.game.scene.remove(bomb.mesh);
    if (bomb.disposables) {
      for (const d of bomb.disposables) {
        try { if (d && d.dispose) d.dispose(); } catch (err) { /* already released */ }
      }
      bomb.disposables = null;
    }

    const level = this.game.level;
    const cells = [];
    const seen = new Set();
    const addCell = (x, z) => {
      const key = z * level.cols + x;
      if (seen.has(key)) return false;
      if (!level.inBounds(x, z) || level.isWall(x, z)) return false;
      seen.add(key);
      cells.push({ x, z, world: level.cellToWorld(x, z, 0) });
      return true;
    };

    addCell(bomb.cell.x, bomb.cell.z);
    for (const [dx, dz] of DIRS) {
      for (let r = 1; r <= bomb.range; r++) {
        const x = bomb.cell.x + dx * r;
        const z = bomb.cell.z + dz * r;
        if (!level.inBounds(x, z) || level.isWall(x, z) || level.isVoid(x, z)) break;
        const isBlock = level.isBlock(x, z);
        if (isBlock) {
          addCell(x, z);
          this.game.destroyBlockAt(x, z, 'bomb');
          if (!bomb.pierce) break;
        } else {
          addCell(x, z);
        }
      }
    }

    // chain other bombs
    for (const other of [...this.list]) {
      if (other.dead) continue;
      const hit = cells.some((c) => c.x === other.cell.x && c.z === other.cell.z);
      if (hit) {
        if (!this.pendingChains.some((p) => p.bomb === other)) {
          this.pendingChains.push({ bomb: other, t: 0.06 + Math.random() * 0.07 });
        }
      }
    }

    const accent = 0xffa04a;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      this.game.fx.explosionCell(c.world, this.game.theme.accent, bomb.range > 3, i === 0);
      if (bomb.fireTrail && Math.random() < 0.75) this.spawnFire(c);
    }
    this.game.blastDamage(cells, bomb.damage || 1, { fromPlayer: bomb.owner === 'player' });
    this.game.destroyProjectilesInCells(cells);

    const playerDist = this.game.player ? this.game.player.pos.distanceTo(bomb.pos) : 0;
    this.game.fx.shake(Math.max(0.12, 0.5 - playerDist * 0.02));
    this.game.audio.play('explosion', { big: bomb.range >= 3, pan: this.panFor(bomb) });
    if (bomb.owner === 'player') this.game.stats.bombsUsed++;
    else this.game.stats.enemyBombs++;
  }

  spawnFire(cell) {
    const existing = this.fires.find((f) => f.cell.x === cell.x && f.cell.z === cell.z);
    if (existing) { existing.life = Math.max(existing.life, 2.2); return; }
    const group = new THREE.Group();
    const world = this.game.level.cellToWorld(cell.x, cell.z, 0);
    group.position.copy(world);
    const sprites = [];
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.fireTex, color: i === 0 ? 0xfff0c0 : 0xff7a2a, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      s.position.set((Math.random() - 0.5) * 0.7, 0.25 + Math.random() * 0.25, (Math.random() - 0.5) * 0.7);
      s.scale.setScalar(0.8 + i * 0.25);
      group.add(s);
      sprites.push(s);
    }
    this.game.scene.add(group);
    this.fires.push({
      cell: { ...cell }, group, sprites, life: 2.4, seed: Math.random() * 10
    });
  }

  detonateRemote() {
    let n = 0;
    for (const b of [...this.list]) {
      if (b.owner === 'player') { this.detonate(b); n++; }
    }
    return n;
  }

  dispose() {
    for (const b of this.list) {
      this.game.scene.remove(b.mesh);
      if (b.disposables) {
        for (const d of b.disposables) {
          try { if (d && d.dispose) d.dispose(); } catch (err) { /* already released */ }
        }
        b.disposables = null;
      }
    }
    this.list.length = 0;
    for (const f of this.fires) {
      this.game.scene.remove(f.group);
      f.sprites.forEach((s) => s.material.dispose());
      f.group.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
    }
    this.fires.length = 0;
    this.pendingChains.length = 0;
    for (const d of [this.geo, this.fuseGeo, this.bandGeo, this.ringGeo,
      this.bodyMat, this.bodyMatEnemy, this.bandMat, this.bandMatEnemy,
      this.fuseMat, this.ringMat, this.ringMatEnemy]) {
      try { if (d && d.dispose) d.dispose(); } catch (err) { /* already released */ }
    }
  }
}
