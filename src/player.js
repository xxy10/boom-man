// The bomber: grid movement, stats, damage, and a hand-built character model.
import * as THREE from 'three';
import { CELL } from './level.js';
import { addInkOutline } from './outline.js';

let TOON_RAMP = null;

function std(color, opts = {}) {
  return new THREE.MeshToonMaterial({
    gradientMap: TOON_RAMP,
    color,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    flatShading: opts.flat ?? false
  });
}

export class Player {
  constructor(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.visual = new THREE.Group();
    this.root.add(this.visual);
    this.spawnAnim = 1;
    this.dead = false;
    this.hurtFlash = 0;

    this.resetStats();
    TOON_RAMP = game.textures.toon;
    this.buildModel();

    this.cell = { x: 1, z: 1 };
    this.pos = new THREE.Vector3();
    this.moving = false;
    this.moveT = 0;
    this.fromCell = { x: 1, z: 1 };
    this.toCell = { x: 1, z: 1 };
    this.facing = { x: 0, z: 1 };
    this.walkPhase = 0;
    this.stepBob = 0;
    this.squash = 0;
    this.invuln = 0;
    this.placeCooldown = 0;
    this.time = 0;
  }

  resetStats() {
    this.stats = {
      maxHp: 3, hp: 3,
      bombs: 2, blast: 2,
      speed: 6.4,
      pierce: false, kick: false, remote: false, fireTrail: false, magnet: false,
      shieldMax: 0, shield: 0,
      damage: 1, fuse: 2.35,
      luck: 0, regen: 0, slow: 0,
      iframe: 1.45,
      rerollDiscount: 0
    };
  }

  buildModel() {
    const g = this.visual;
    // shadow
    const shadowTex = this.game.textures.shadow;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.75, depthWrite: false })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    this.root.add(shadow);
    this.shadow = shadow;

    const suit = std(0x3a86c8, { roughness: 0.65, metalness: 0.1 });
    const suitLight = std(0x9fe6ff, { roughness: 0.5, metalness: 0.08 });
    const helmet = std(0xf6fbff, { roughness: 0.3, metalness: 0.25 });
    const dark = std(0x1c2a3e, { roughness: 0.6, metalness: 0.3 });
    const glove = std(0xf8fcff, { roughness: 0.7 });
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x1b3a4a, emissive: 0x5ee7ff, emissiveIntensity: 1.7,
      roughness: 0.15, metalness: 0.7
    });
    this.mats = [suit, suitLight, helmet, dark, glove, visorMat];
    this.flashMats = [suit, suitLight, helmet, dark, glove];
    this.disposables = [shadow.geometry, shadow.material, ...this.mats];

    // body
    this.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.26, 6, 12), suit);
    this.body.position.y = 0.72;
    this.body.scale.set(1.06, 0.92, 0.9);
    this.body.castShadow = true;
    g.add(this.body);

    // belt
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.48), dark);
    belt.position.y = 0.52;
    g.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.06), new THREE.MeshStandardMaterial({
      color: 0x9fe8ff, emissive: 0x5ee7ff, emissiveIntensity: 1.3, metalness: 0.8, roughness: 0.2
    }));
    buckle.position.set(0, 0.52, 0.25);
    g.add(buckle);
    this.disposables.push(buckle.material, belt.geometry, buckle.geometry);

    // head + helmet
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.295, 20, 16), helmet);
    head.position.y = 1.16;
    head.castShadow = true;
    g.add(head);
    this.head = head;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.315, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), std(0x3f6f92, { metalness: 0.5, roughness: 0.35 }));
    dome.position.y = 1.19;
    g.add(dome);
    this.disposables.push(dome.material, dome.geometry, head.geometry);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.1), visorMat);
    visor.position.set(0, 1.17, 0.255);
    visor.rotation.x = -0.06;
    g.add(visor);
    this.visor = visor;
    const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.21, 0.05), dark);
    visorFrame.position.set(0, 1.17, 0.235);
    g.add(visorFrame);
    this.disposables.push(visorFrame.geometry);

    // ear pods
    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 12), suitLight);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(s * 0.29, 1.15, 0);
      g.add(pod);
      this.disposables.push(pod.geometry);
    }

    // backpack
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.22), dark);
    pack.position.set(0, 0.78, -0.32);
    pack.castShadow = true;
    g.add(pack);
    this.disposables.push(pack.geometry);
    const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.34, 10), new THREE.MeshStandardMaterial({
      color: 0x2c3b4d, emissive: 0xff8a3c, emissiveIntensity: 0.55, metalness: 0.7, roughness: 0.3
    }));
    canister.position.set(0.17, 0.8, -0.4);
    g.add(canister);
    this.disposables.push(canister.geometry, canister.material);
    const canister2 = canister.clone();
    canister2.position.x = -0.17;
    canister2.material = canister.material;
    g.add(canister2);
    this.disposables.push(canister2.geometry);

    // fuse antenna
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.024, 0.4, 6), dark);
    antenna.position.set(0, 1.02, -0.32);
    antenna.rotation.x = -0.35;
    g.add(antenna);
    this.disposables.push(antenna.geometry);
    const spark = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.game.textures.glow, color: 0xffb45a, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    spark.scale.setScalar(0.42);
    spark.position.set(0, 1.22, -0.4);
    g.add(spark);
    this.spark = spark;
    this.disposables.push(spark.material);

    // arms
    this.armL = this.makeArm(-1, suit, glove);
    this.armR = this.makeArm(1, suit, glove);
    // legs
    this.legL = this.makeLeg(-1, dark);
    this.legR = this.makeLeg(1, dark);

    // personal light
    const light = new THREE.PointLight(0xbfe9ff, 3.2, 8, 2);
    light.position.set(0, 1.9, 0.4);
    this.root.add(light);
    this.light = light;

    // ground ring: helps the hero read against busy floors
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9fefff, transparent: true, opacity: 0.32,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.66, 40), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.035;
    this.root.add(ring);
    this.groundRing = ring;
    this.disposables.push(ring.geometry, ringMat);

    this.root.scale.setScalar(1.12);
    this.outlineMat = addInkOutline(this.visual, 0x081018, 1.055);
    this.disposables.push(this.outlineMat);
    this.game.scene.add(this.root);
  }

  makeArm(side, suit, glove) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.37, 0.92, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.24, 4, 8), suit);
    arm.position.y = -0.14;
    arm.castShadow = true;
    pivot.add(arm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), glove);
    hand.position.y = -0.33;
    pivot.add(hand);
    this.visual.add(pivot);
    this.disposables.push(arm.geometry, hand.geometry);
    return pivot;
  }

  makeLeg(side, dark) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.17, 0.4, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.16, 4, 8), dark);
    leg.position.y = -0.12;
    leg.castShadow = true;
    pivot.add(leg);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.34), std(0x243246, { roughness: 0.7 }));
    boot.position.set(0, -0.27, 0.06);
    pivot.add(boot);
    this.visual.add(pivot);
    this.disposables.push(leg.geometry, boot.geometry, boot.material);
    return pivot;
  }

  spawnAt(cell, worldPos) {
    this.cell = { x: cell.x, z: cell.z };
    this.fromCell = { ...this.cell };
    this.toCell = { ...this.cell };
    this.pos.copy(worldPos);
    this.moving = false;
    this.moveT = 0;
    this.dead = false;
    this.visual.visible = true;
    this.invuln = 1.1;
    this.root.position.copy(worldPos);
    this.spawnAnim = 0;
    this.shadow.visible = true;
  }

  setFacing(dx, dz) {
    if (dx === 0 && dz === 0) return;
    this.facing = { x: dx, z: dz };
    const target = Math.atan2(dx, dz);
    let cur = this.root.rotation.y;
    let diff = target - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.root.rotation.y = cur + diff * 0.35;
  }

  canStep(x, z) {
    const lvl = this.game.level;
    if (!lvl.isWalkable(x, z)) return false;
    if (this.game.bombs.bombAt(x, z)) {
      if (this.stats.kick && this.game.bombs.kick(x, z, { x: x - this.cell.x, z: z - this.cell.z })) {
        return true;
      }
      return false;
    }
    return true;
  }

  beginStep(nx, nz) {
    const dx = nx - this.cell.x, dz = nz - this.cell.z;
    this.setFacing(dx, dz);
    if (!this.canStep(nx, nz)) {
      this.bump = 0.12;
      return false;
    }
    this.fromCell = { ...this.cell };
    this.toCell = { x: nx, z: nz };
    this.moving = true;
    this.moveT = 0;
    return true;
  }

  arrive() {
    this.cell = { ...this.toCell };
    this.moving = false;
    this.pos.copy(this.game.level.cellToWorld(this.cell.x, this.cell.z, 0));
    this.game.onPlayerEnterCell(this.cell);
  }

  update(dt, time) {
    this.time = time;
    if (this.dead) {
      // collapse animation
      this.visual.rotation.z += dt * 2.4;
      this.visual.position.y = Math.max(-0.35, this.visual.position.y - dt * 1.6);
      this.root.position.copy(this.pos);
      return;
    }
    this.spawnAnim = Math.min(1, this.spawnAnim + dt * 3.4);
    this.invuln = Math.max(0, this.invuln - dt);
    this.placeCooldown = Math.max(0, this.placeCooldown - dt);
    this.squash = Math.max(0, this.squash - dt);
    this.bump = Math.max(0, (this.bump ?? 0) - dt);

    const input = this.game.getMoveDir();
    if (!this.moving && (input.x !== 0 || input.z !== 0)) {
      this.setFacing(input.x, input.z);
      this.beginStep(this.cell.x + input.x, this.cell.z + input.z);
    }

    if (this.moving) {
      const dur = CELL / this.stats.speed;
      this.moveT += dt / dur;
      this.walkPhase += dt * 10;
      if (this.moveT >= 1) {
        this.pos.copy(this.game.level.cellToWorld(this.toCell.x, this.toCell.z, 0));
        this.arrive();
        this.moveT = 0;
        // continue held direction / click path immediately
        const d = this.game.getMoveDir();
        if (d.x !== 0 || d.z !== 0) {
          if (this.beginStep(this.cell.x + d.x, this.cell.z + d.z)) this.moveT = 0;
        }
      } else {
        const a = this.game.level.cellToWorld(this.fromCell.x, this.fromCell.z, 0);
        const b = this.game.level.cellToWorld(this.toCell.x, this.toCell.z, 0);
        this.pos.lerpVectors(a, b, this.moveT);
      }
    } else {
      this.walkPhase += dt * 2;
    }

    this.root.position.copy(this.pos);
    this.root.position.y = 0;

    // animation
    const walking = this.moving;
    const animSpeed = walking ? 13 : 3.2;
    const swing = Math.sin(this.walkPhase * (walking ? 1 : 0.4)) * (walking ? 0.62 : 0.08);
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.armL.rotation.x = -swing * 0.85;
    this.armR.rotation.x = swing * 0.85;
    const bob = walking ? Math.abs(Math.sin(this.walkPhase)) * 0.07 : Math.sin(time * 2.2) * 0.018;
    this.visual.position.y = bob;

    // squash when placing bomb
    const sq = this.squash > 0 ? Math.sin((this.squash / 0.22) * Math.PI) * 0.16 : 0;
    this.visual.scale.set(1 + sq * 0.6, 1 - sq, 1 + sq * 0.6);

    // face rotation smoothing when idle facing kept
    if (!this.moving) {
      // tiny idle sway
      this.visual.rotation.z = Math.sin(time * 1.6) * 0.012;
    } else {
      this.visual.rotation.z = 0;
    }

    // bump feedback
    if (this.bump > 0) {
      const k = this.bump / 0.12;
      this.visual.position.z = this.facing.z * 0.09 * k;
      this.visual.position.x = this.facing.x * 0.09 * k;
    } else {
      this.visual.position.x *= 0.8;
      this.visual.position.z *= 0.8;
    }

    // spawn pop
    const s = 0.6 + 0.4 * this.spawnAnim;
    this.visual.scale.multiplyScalar(this.spawnAnim < 1 ? s : 1);

    // invulnerability blink
    const blink = this.invuln > 0 && this.invuln < 1.0 ? Math.sin(time * 34) > -0.2 : true;
    this.visual.visible = blink;

    // hurt emissive flash
    if (this.hurtFlash > 0) {
      this.hurtFlash -= dt;
      const k = Math.max(0, this.hurtFlash / 0.35);
      for (const m of this.flashMats) {
        m.emissive.setRGB(k * 0.9, k * 0.06, k * 0.12);
      }
      this.visor.material.emissiveIntensity = 1.7 + k * 2.2;
    } else {
      this.visor.material.emissiveIntensity = 1.7;
    }

    // spark flicker
    const flick = 0.86 + Math.sin(time * 17) * 0.14;
    this.spark.scale.setScalar(0.36 * flick);
    this.spark.material.opacity = 0.75 + Math.sin(time * 21) * 0.25;
    this.light.intensity = 3.0 + Math.sin(time * 5) * 0.3;
    this.shadow.position.y = 0.025;
    this.groundRing.material.opacity = 0.22 + Math.sin(time * 3.2) * 0.08;
    this.groundRing.scale.setScalar(0.96 + Math.sin(time * 3.2) * 0.04);
    this.groundRing.visible = blink;
  }

  placeSquash() {
    this.squash = 0.22;
  }

  onFloorStart(isNew) {
    this.stats.shield = this.stats.shieldMax;
    if (isNew && this.stats.regen > 0) this.stats.hp = Math.min(this.stats.maxHp, this.stats.hp + this.stats.regen);
    this.invuln = 1.0;
    this.dead = false;
    this.visual.visible = true;
    this.visual.position.y = 0;
    this.visual.rotation.z = 0;
  }

  heal(n) {
    const before = this.stats.hp;
    this.stats.hp = Math.min(this.stats.maxHp, this.stats.hp + n);
    return this.stats.hp > before;
  }

  damage(amount, silent = false) {
    if (this.dead || this.invuln > 0) return false;
    if (this.stats.shield > 0) {
      this.stats.shield--;
      this.invuln = 0.9;
      this.game.audio.play('hurtBlocked');
      this.game.fx.shockwave(this.pos, 0x5ee7ff, 2.2, 0.2);
      this.game.ui.flashDamage(0.25);
      this.game.ui.updateHud();
      return false;
    }
    this.stats.hp -= amount;
    this.invuln = this.stats.iframe;
    this.hurtFlash = 0.35;
    this.game.fx.shake(0.55);
    this.game.fx.sparks.spawn({
      pos: this.pos.clone().setY(0.9), speed: 4.5, life: 0.5, size: 0.4, sizeEnd: 0.02,
      colorA: new THREE.Color(0xffffff), colorB: new THREE.Color(0xff4050), gravity: 3, drag: 2
    });
    if (!silent) {
      this.game.audio.play('hurt');
      this.game.ui.flashDamage(0.85);
      this.game.ui.updateHud();
    }
    if (this.stats.hp <= 0) {
      this.stats.hp = 0;
      this.die();
    }
    return true;
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.moving = false;
    this.game.onPlayerDeath();
  }

  dispose() {
    this.game.scene.remove(this.root);
    for (const d of this.disposables) {
      if (d && d.isBufferGeometry) d.dispose();
      else if (d && d.isMaterial) d.dispose();
    }
  }
}
