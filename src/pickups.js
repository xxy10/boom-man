// Pickups: coins, hearts, bomb/fire/speed upgrades, relics. Floaty, glowy, magnetic.
import * as THREE from 'three';

let TOON_RAMP = null;

const TYPE_COLORS = {
  coin: 0xffcf5a, heart: 0xff4d6a, bomb: 0x9fe8ff,
  blast: 0xff8a3c, speed: 0x7dffd4, relic: 0xc9a0ff
};

function mat(color, opts = {}) {
  return new THREE.MeshToonMaterial({
    gradientMap: TOON_RAMP,
    color,
    emissive: opts.emissive ?? color,
    emissiveIntensity: opts.emissiveIntensity ?? 0.35,
    flatShading: opts.flat ?? false
  });
}

function heartGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.5);
  s.bezierCurveTo(-0.55, -0.05, -0.5, 0.45, -0.22, 0.45);
  s.bezierCurveTo(-0.05, 0.45, 0, 0.3, 0, 0.2);
  s.bezierCurveTo(0, 0.3, 0.05, 0.45, 0.22, 0.45);
  s.bezierCurveTo(0.5, 0.45, 0.55, -0.05, 0, -0.5);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.22, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 12
  });
  geo.center();
  return geo;
}

export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = [];
    TOON_RAMP = game.textures.toon;
    this.geos = {
      coin: new THREE.CylinderGeometry(0.24, 0.24, 0.07, 20),
      coinRim: new THREE.TorusGeometry(0.235, 0.026, 5, 20),
      heart: heartGeometry(),
      bomb: new THREE.SphereGeometry(0.26, 16, 12),
      bombBand: new THREE.TorusGeometry(0.265, 0.03, 5, 18),
      bombFuse: new THREE.CylinderGeometry(0.02, 0.03, 0.2, 5),
      blast: new THREE.ConeGeometry(0.24, 0.5, 5),
      blastInner: new THREE.ConeGeometry(0.12, 0.3, 4),
      speed: new THREE.OctahedronGeometry(0.27, 0),
      relic: new THREE.OctahedronGeometry(0.32, 0),
      relicRing: new THREE.TorusGeometry(0.44, 0.03, 6, 28),
      relicRing2: new THREE.TorusGeometry(0.34, 0.02, 5, 24)
    };
    this.ringGeo = new THREE.TorusGeometry(0.42, 0.022, 5, 26);
    this.mats = {};
    for (const [type, color] of Object.entries(TYPE_COLORS)) {
      this.mats[type] = mat(color, {
        emissiveIntensity: type === 'relic' ? 1.8 : type === 'heart' ? 0.7 : 0.55,
        metalness: type === 'coin' ? 0.9 : 0.45,
        roughness: type === 'coin' ? 0.22 : 0.3
      });
    }
    this.glowMatBase = new THREE.SpriteMaterial({
      map: game.textures.glow, color: 0xffffff, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    this.darkMat = mat(0x1b1e26, { metalness: 0.7, roughness: 0.35, emissive: 0x000000, emissiveIntensity: 0 });
  }

  spawn(cell, type, opts = {}) {
    const level = this.game.level;
    const pos = level.cellToWorld(cell.x, cell.z, 0);
    pos.x += (Math.random() - 0.5) * (opts.scatter ?? 0.35);
    pos.z += (Math.random() - 0.5) * (opts.scatter ?? 0.35);
    const group = new THREE.Group();
    group.position.copy(pos);
    const color = TYPE_COLORS[type] ?? 0xffffff;
    const item = new THREE.Group();
    let mesh;
    if (type === 'coin') {
      mesh = new THREE.Mesh(this.geos.coin, this.mats.coin);
      mesh.rotation.x = Math.PI / 2;
      const rim = new THREE.Mesh(this.geos.coinRim, this.mats.coin);
      item.add(mesh, rim);
    } else if (type === 'heart') {
      mesh = new THREE.Mesh(this.geos.heart, this.mats.heart);
      item.add(mesh);
    } else if (type === 'bomb') {
      mesh = new THREE.Mesh(this.geos.bomb, this.darkMat);
      mesh.position.y = 0;
      const band = new THREE.Mesh(this.geos.bombBand, this.mats.bomb);
      band.rotation.x = Math.PI / 2;
      item.add(mesh, band);
      const fuse = new THREE.Mesh(this.geos.bombFuse, this.mats.bomb);
      fuse.position.set(0.08, 0.3, 0);
      fuse.rotation.z = -0.4;
      item.add(fuse);
    } else if (type === 'blast') {
      mesh = new THREE.Mesh(this.geos.blast, this.mats.blast);
      const inner = new THREE.Mesh(this.geos.blastInner, this.mats.coin);
      inner.position.y = -0.02;
      item.add(mesh, inner);
    } else if (type === 'speed') {
      mesh = new THREE.Mesh(this.geos.speed, this.mats.speed);
      mesh.scale.set(0.65, 1.25, 0.65);
      item.add(mesh);
    } else if (type === 'relic') {
      mesh = new THREE.Mesh(this.geos.relic, this.mats.relic);
      item.add(mesh);
      const ring = new THREE.Mesh(this.geos.relicRing, this.mats.coin);
      ring.rotation.x = Math.PI / 2;
      item.add(ring);
      const ring2 = new THREE.Mesh(this.geos.relicRing2, this.mats.relic);
      ring2.rotation.x = Math.PI / 2.6;
      ring2.rotation.y = 0.6;
      item.add(ring2);
    }
    item.position.y = 0.7;
    for (const m of item.children) if (m.isMesh) m.castShadow = true;
    group.add(item);

    const glow = new THREE.Sprite(this.glowMatBase.clone());
    glow.material.color.setHex(color);
    glow.scale.setScalar(type === 'relic' ? 1.8 : 1.1);
    glow.position.y = 0.7;
    glow.material.opacity = type === 'relic' ? 0.7 : 0.4;
    group.add(glow);
    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    group.add(ring);
    this.game.scene.add(group);

    const p = {
      cell: { x: cell.x, z: cell.z },
      type, value: opts.value ?? 1,
      group, item, glow, ring,
      baseY: 0.7,
      phase: Math.random() * 10,
      life: opts.life ?? 0,
      spawnT: 0.45,
      dead: false,
      magnetized: false,
      pos: group.position
    };
    this.list.push(p);
    this.game.fx.pickupBurst(new THREE.Vector3(pos.x, 0.3, pos.z), color);
    return p;
  }

  update(dt, time) {
    const player = this.game.player;
    for (const p of [...this.list]) {
      if (p.dead) continue;
      p.spawnT = Math.max(0, p.spawnT - dt);
      const t = time + p.phase;
      p.item.rotation.y += dt * (p.type === 'coin' ? 2.6 : 1.5);
      p.item.position.y = p.baseY + Math.sin(t * 2.4) * 0.12 + (p.spawnT > 0 ? p.spawnT * 1.4 : 0);
      p.glow.position.y = p.item.position.y;
      p.glow.scale.setScalar((p.type === 'relic' ? 1.8 : 1.1) + Math.sin(t * 3.2) * 0.12);
      p.ring.scale.setScalar(1 + Math.sin(t * 2.6) * 0.1);
      p.ring.material.opacity = 0.32 + Math.sin(t * 3) * 0.12;

      if (!player || player.dead) continue;
      const dist = p.pos.distanceTo(player.pos);
      if (player.stats.magnet && dist < 5 && p.spawnT <= 0) {
        p.magnetized = true;
      }
      if (p.magnetized) {
        const dir = new THREE.Vector3().subVectors(player.pos, p.pos).setY(0);
        const d = dir.length();
        if (d < 0.55) { this.collect(p); continue; }
        dir.normalize();
        const spd = 9 * dt;
        p.pos.addScaledVector(dir, Math.min(spd, d));
        p.cell = this.game.level.worldToCell(p.pos.x, p.pos.z);
      } else if (dist < 1.0 && p.spawnT <= 0) {
        this.collect(p);
        continue;
      }
    }
  }

  collect(p) {
    if (!p || p.dead) return;
    p.dead = true;
    const idx = this.list.indexOf(p);
    if (idx >= 0) this.list.splice(idx, 1);
    this.game.scene.remove(p.group);
    try {
      if (p.ring && p.ring.material) p.ring.material.dispose();
      if (p.glow && p.glow.material) p.glow.material.dispose();
    } catch (err) { /* already released */ }
    // shared geometries/materials remain owned by the manager
    this.game.onPickupCollected(p.type, p.value, p.pos.clone());
  }

  collectAt(cell) {
    for (const p of [...this.list]) {
      if (p.cell.x === cell.x && p.cell.z === cell.z && !p.dead && p.spawnT <= 0) {
        this.collect(p);
      }
    }
  }

  countType(type) {
    let n = 0;
    for (const p of this.list) if (p.type === type) n++;
    return n;
  }

  dispose() {
    for (const p of this.list) {
      this.game.scene.remove(p.group);
      try {
        if (p.ring && p.ring.material) p.ring.material.dispose();
        if (p.glow && p.glow.material) p.glow.material.dispose();
      } catch (err) { /* already released */ }
    }
    this.list.length = 0;
    const set = new Set();
    for (const g of Object.values(this.geos)) if (g && !set.has(g)) { set.add(g); g.dispose(); }
    if (this.ringGeo && !set.has(this.ringGeo)) this.ringGeo.dispose();
    for (const m of Object.values(this.mats)) if (m && !set.has(m)) { set.add(m); m.dispose(); }
    if (this.darkMat) this.darkMat.dispose();
    if (this.glowMatBase) this.glowMatBase.dispose();
  }
}
