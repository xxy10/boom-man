// Visual effects: GPU point particles, debris, flame sprites, shockwaves, screen shake.
import * as THREE from 'three';

const PARTICLE_VERT = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (620.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

const PARTICLE_FRAG = `
uniform sampler2D uMap;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  if (t.a < 0.01) discard;
  gl_FragColor = vec4(vColor, t.a * vAlpha);
}`;

class ParticlePool {
  constructor(scene, tex, capacity, blending) {
    this.capacity = capacity;
    this.cursor = 0;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.s0 = new Float32Array(capacity);
    this.s1 = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.colA = new Float32Array(capacity * 3);
    this.colB = new Float32Array(capacity * 3);
    this.baseAlpha = new Float32Array(capacity);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending
    });
    this.geo = geo;
    this.mat = mat;
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.scene = scene;
  }

  spawn(o) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    const px = o.pos.x + (o.jitter ? (Math.random() - 0.5) * o.jitter : 0);
    const py = o.pos.y + (o.jitter ? (Math.random() - 0.5) * o.jitter : 0);
    const pz = o.pos.z + (o.jitter ? (Math.random() - 0.5) * o.jitter : 0);
    this.pos[i * 3] = px; this.pos[i * 3 + 1] = py; this.pos[i * 3 + 2] = pz;
    const spd = o.speed ?? 2;
    let dx, dy, dz;
    if (o.dir) {
      dx = o.dir.x + (Math.random() - 0.5) * (o.spread ?? 0.6);
      dy = o.dir.y + (Math.random() - 0.5) * (o.spread ?? 0.6);
      dz = o.dir.z + (Math.random() - 0.5) * (o.spread ?? 0.6);
    } else {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      dx = Math.sin(phi) * Math.cos(theta);
      dy = Math.abs(Math.cos(phi)) * (o.upBias ?? 0.7);
      dz = Math.sin(phi) * Math.sin(theta);
    }
    const l = Math.hypot(dx, dy, dz) || 1;
    const sp = spd * (0.45 + Math.random() * 0.8);
    this.vel[i * 3] = (dx / l) * sp;
    this.vel[i * 3 + 1] = (dy / l) * sp;
    this.vel[i * 3 + 2] = (dz / l) * sp;
    this.maxLife[i] = this.life[i] = (o.life ?? 0.7) * (0.7 + Math.random() * 0.6);
    this.s0[i] = (o.size ?? 0.5) * (0.7 + Math.random() * 0.6);
    this.s1[i] = o.sizeEnd ?? this.s0[i] * 0.15;
    this.size[i] = this.s0[i];
    this.alpha[i] = 0;
    this.baseAlpha[i] = o.alpha ?? 1;
    this.grav[i] = o.gravity ?? 4;
    this.drag[i] = o.drag ?? 1.8;
    const ca = o.colorA ?? new THREE.Color(0xffffff);
    const cb = o.colorB ?? ca;
    this.colA[i * 3] = ca.r; this.colA[i * 3 + 1] = ca.g; this.colA[i * 3 + 2] = ca.b;
    this.colB[i * 3] = cb.r; this.colB[i * 3 + 1] = cb.g; this.colB[i * 3 + 2] = cb.b;
    this.col[i * 3] = ca.r; this.col[i * 3 + 1] = ca.g; this.col[i * 3 + 2] = ca.b;
  }

  update(dt) {
    const n = this.capacity;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const drag = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= drag;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.04) {
        this.pos[i * 3 + 1] = 0.04;
        this.vel[i * 3 + 1] *= -0.25;
      }
      const t = this.life[i] / this.maxLife[i];
      const t2 = 1 - t;
      this.alpha[i] = this.baseAlpha[i] * Math.min(1, (1 - t) * 8) * Math.pow(t, 0.7);
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t2;
      this.col[i * 3] = this.colA[i * 3] + (this.colB[i * 3] - this.colA[i * 3]) * t2;
      this.col[i * 3 + 1] = this.colA[i * 3 + 1] + (this.colB[i * 3 + 1] - this.colA[i * 3 + 1]) * t2;
      this.col[i * 3 + 2] = this.colA[i * 3 + 2] + (this.colB[i * 3 + 2] - this.colA[i * 3 + 2]) * t2;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
export class FX {
  constructor(scene, textures, camera) {
    this.scene = scene;
    this.tex = textures;
    this.camera = camera;
    this.trauma = 0;
    this.shakeSeed = Math.random() * 100;
    this.sparks = new ParticlePool(scene, textures.spark, 700, THREE.AdditiveBlending);
    this.smoke = new ParticlePool(scene, textures.spark, 260, THREE.NormalBlending);
    this.smoke.mat.fragmentShader = PARTICLE_FRAG.replace('gl_FragColor = vec4(vColor, t.a * vAlpha);', 'gl_FragColor = vec4(vColor, t.a * vAlpha * 0.5);');
    this.smoke.mat.needsUpdate = true;

    // flame sprite pool
    this.flames = [];
    for (let i = 0; i < 110; i++) {
      const mat = new THREE.SpriteMaterial({
        map: textures.flame, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      sp.renderOrder = 5;
      scene.add(sp);
      this.flames.push({ sp, life: 0, maxLife: 0, baseScale: 1, rise: 0, grow: 0 });
    }
    this.flameCursor = 0;

    // burning-ground quads: these carry the readable cross of the blast
    this.groundFireGeo = new THREE.PlaneGeometry(2, 2);
    this.groundFires = [];
    for (let i = 0; i < 44; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: textures.flame, transparent: true, opacity: 0, color: 0xff8a3c,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(this.groundFireGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 4;
      scene.add(mesh);
      this.groundFires.push({ mesh, life: 0, maxLife: 0, baseScale: 1, grow: 1.2, rot: 0 });
    }
    this.groundFireCursor = 0;

    // ground shockwave rings
    this.rings = [];
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: textures.ring, transparent: true, opacity: 0, color: 0xffffff,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 4;
      scene.add(mesh);
      this.rings.push({ mesh, life: 0, maxLife: 0, maxScale: 3, rise: 0 });
    }
    this.ringCursor = 0;

    // debris instanced cubes
    this.debrisCount = 42;
    const geo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
    const mat = new THREE.MeshStandardMaterial({ color: 0xaa9a80, roughness: 0.9, metalness: 0.05 });
    this.debrisMesh = new THREE.InstancedMesh(geo, mat, this.debrisCount);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.count = 0;
    scene.add(this.debrisMesh);
    this.debris = [];
    for (let i = 0; i < this.debrisCount; i++) {
      this.debris.push({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), scale: 1 });
    }
    this.debrisCursor = 0;
    this._dummy = new THREE.Object3D();
    this.debrisColor = new THREE.Color(0xaa9a80);

    // explosion light pool
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffa050, 0, 13, 2);
      scene.add(l);
      this.lights.push({ light: l, life: 0, maxLife: 0, power: 0 });
    }
    this.lightCursor = 0;

    // floating text pool
    this.texts = [];
    for (let i = 0; i < 14; i++) {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 72;
      const texture = new THREE.CanvasTexture(c);
      texture.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      sp.renderOrder = 20;
      sp.scale.set(2.4, 0.7, 1);
      scene.add(sp);
      this.texts.push({ sp, canvas: c, texture, life: 0, maxLife: 0, vy: 1.2, baseY: 1 });
    }
    this.textCursor = 0;

    // ambient dust
    this.dustCount = 260;
    const dpos = new Float32Array(this.dustCount * 3);
    this.dustPhase = new Float32Array(this.dustCount);
    for (let i = 0; i < this.dustCount; i++) {
      dpos[i * 3] = (Math.random() - 0.5) * 64;
      dpos[i * 3 + 1] = Math.random() * 7 + 0.3;
      dpos[i * 3 + 2] = (Math.random() - 0.5) * 64;
      this.dustPhase[i] = Math.random() * 100;
    }
    const dgeo = new THREE.BufferGeometry();
    dgeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
    const dmat = new THREE.PointsMaterial({
      map: textures.spark, color: 0xc8ffd4, size: 0.22, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true
    });
    this.dust = new THREE.Points(dgeo, dmat);
    this.dust.frustumCulled = false;
    scene.add(this.dust);
    this.dustMat = dmat;
    this.dustGeo = dgeo;
    this.dustColor = new THREE.Color(0xc8ffd4);
    this.themeAccent = new THREE.Color(0xffa050);

    this._colA = new THREE.Color();
    this._colB = new THREE.Color();
  }

  setTheme(theme) {
    this.themeAccent.setHex(theme.accent);
    this.dustColor.setHex(theme.dust);
    this.dustMat.color.setHex(theme.dust);
    this.debrisColor.setHex(theme.blockTint).multiplyScalar(0.85);
    this.debrisMesh.material.color.copy(this.debrisColor);
  }

  shake(amount) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  getShakeOffset(time) {
    if (this.trauma <= 0.001) return { x: 0, y: 0, z: 0 };
    const t = this.trauma * this.trauma;
    const s = this.shakeSeed;
    return {
      x: (Math.sin(time * 43 + s) * 0.6 + Math.sin(time * 71 + s * 2) * 0.4) * 0.55 * t,
      y: (Math.sin(time * 51 + s * 3) * 0.5 + Math.sin(time * 87 + s) * 0.5) * 0.4 * t,
      z: Math.sin(time * 39 + s * 2) * 0.2 * t
    };
  }

  // ── explosion visuals for one tile ────────────────────────────────────────
  explosionCell(pos, accent, big = false, withLight = false) {
    const colHot = this._colA.setHex(0xffd27a);
    const colAccent = this._colB.setHex(accent ?? 0xff9a3c);
    // flames
    const n = big ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const f = this.flames[this.flameCursor];
      this.flameCursor = (this.flameCursor + 1) % this.flames.length;
      f.sp.visible = true;
      f.sp.position.set(
        pos.x + (Math.random() - 0.5) * 1.0,
        0.3 + Math.random() * 0.35,
        pos.z + (Math.random() - 0.5) * 1.0
      );
      f.sp.material.rotation = Math.random() * Math.PI * 2;
      f.sp.material.color.setHex(Math.random() < 0.7 ? 0xff9a3c : 0xffd27a);
      f.sp.material.opacity = 0.7;
      const sc = (big ? 1.5 : 1.15) * (0.8 + Math.random() * 0.4);
      f.baseScale = sc;
      f.sp.scale.set(sc, sc, 1);
      f.life = f.maxLife = (big ? 0.58 : 0.44) * (0.8 + Math.random() * 0.35);
      f.rise = 0.5 + Math.random() * 0.8;
      f.grow = 1.3;
    }
    // burning ground tile — makes the cross shape legible
    {
      const gf = this.groundFires[this.groundFireCursor];
      this.groundFireCursor = (this.groundFireCursor + 1) % this.groundFires.length;
      gf.mesh.visible = true;
      gf.mesh.position.set(pos.x, 0.055 + Math.random() * 0.01, pos.z);
      gf.mesh.rotation.z = Math.random() * Math.PI * 2;
      gf.mesh.material.opacity = 0.82;
      gf.mesh.material.color.setHex(Math.random() < 0.6 ? 0xff7a2a : 0xffb050);
      gf.mesh.scale.setScalar(0.55);
      gf.life = gf.maxLife = big ? 0.6 : 0.48;
      gf.baseScale = big ? 1.35 : 1.15;
      gf.grow = 1.1;
    }
    // sparks
    const tint = new THREE.Color(accent ?? 0xff9a3c);
    for (let i = 0; i < (big ? 12 : 8); i++) {
      this.sparks.spawn({
        pos: new THREE.Vector3(pos.x, 0.5, pos.z),
        jitter: 0.9,
        speed: big ? 6.2 : 4.8,
        life: 0.38 + Math.random() * 0.42,
        size: 0.3 + Math.random() * 0.24,
        sizeEnd: 0.02,
        colorA: colHot,
        colorB: Math.random() < 0.5 ? tint : new THREE.Color(0xff5a1a),
        gravity: 6,
        drag: 1.6,
        alpha: 0.9
      });
    }
    // smoke
    for (let i = 0; i < 3; i++) {
      this.smoke.spawn({
        pos: new THREE.Vector3(pos.x, 0.4, pos.z),
        jitter: 0.7,
        speed: 1.3,
        life: 0.9 + Math.random() * 0.6,
        size: 0.9,
        sizeEnd: 2.2,
        colorA: new THREE.Color(0x2a2622),
        colorB: new THREE.Color(0x0e0d0c),
        gravity: -0.6,
        drag: 1.4,
        alpha: 0.4
      });
    }
    // ground ring (only some cells for perf)
    if (Math.random() < 0.55) {
      const r = this.rings[this.ringCursor];
      this.ringCursor = (this.ringCursor + 1) % this.rings.length;
      r.mesh.visible = true;
      r.mesh.position.set(pos.x, 0.06, pos.z);
      r.mesh.material.color.setHex(0xffc070);
      r.mesh.material.opacity = 0.75;
      r.mesh.scale.setScalar(0.5);
      r.life = r.maxLife = 0.4;
      r.maxScale = big ? 3.0 : 2.2;
      r.rise = 0;
    }
    // one light flash for the blast centre only
    if (withLight) {
      const L = this.lights[this.lightCursor];
      this.lightCursor = (this.lightCursor + 1) % this.lights.length;
      L.light.position.set(pos.x, 1.1, pos.z);
      L.light.color.setHex(0xffa050);
      L.light.intensity = 9;
      L.life = L.maxLife = 0.32;
      L.power = 9;
    }
  }

  blockBreak(pos, themeColor) {
    const tint = new THREE.Color(themeColor ?? 0xaa9a80);
    for (let i = 0; i < 9; i++) {
      const d = this.debris[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % this.debris.length;
      d.life = 0.7 + Math.random() * 0.5;
      d.pos.set(pos.x + (Math.random() - 0.5) * 0.7, 0.5 + Math.random() * 0.9, pos.z + (Math.random() - 0.5) * 0.7);
      const a = Math.random() * Math.PI * 2;
      const sp = 2.4 + Math.random() * 3.4;
      d.vel.set(Math.cos(a) * sp, 3 + Math.random() * 4, Math.sin(a) * sp);
      d.rot.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      d.spin.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
      d.scale = 0.7 + Math.random() * 0.9;
    }
    for (let i = 0; i < 10; i++) {
      this.sparks.spawn({
        pos, jitter: 1.1, speed: 4, life: 0.4, size: 0.3, sizeEnd: 0.02,
        colorA: new THREE.Color(0xe8dcc0), colorB: tint, gravity: 7, drag: 2
      });
    }
    for (let i = 0; i < 3; i++) {
      this.smoke.spawn({
        pos, jitter: 0.9, speed: 1.1, life: 0.9, size: 0.8, sizeEnd: 2.0,
        colorA: new THREE.Color(0x3a352c), colorB: new THREE.Color(0x12100c),
        gravity: -0.4, drag: 1.2, alpha: 0.45
      });
    }
  }

  enemyDeath(pos, color, big = false) {
    const c = new THREE.Color(color ?? 0xff6a6a);
    this.sparks.spawn({
      pos: new THREE.Vector3(pos.x, 0.8, pos.z), speed: big ? 9 : 5.5, life: 0.8,
      size: 0.6, sizeEnd: 0.05, colorA: new THREE.Color(0xffffff), colorB: c,
      gravity: 3, drag: 1.2, alpha: 1
    });
    for (let i = 0; i < (big ? 26 : 10); i++) {
      this.sparks.spawn({
        pos: new THREE.Vector3(pos.x, 0.8, pos.z), jitter: 0.6, speed: 6, life: 0.55,
        size: 0.35, sizeEnd: 0.02, colorA: c, colorB: new THREE.Color(0x401030),
        gravity: 4, drag: 1.6, alpha: 1
      });
    }
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.mesh.visible = true;
    r.mesh.position.set(pos.x, 0.1, pos.z);
    r.mesh.material.color.copy(c);
    r.mesh.material.opacity = 0.75;
    r.mesh.scale.setScalar(0.4);
    r.life = r.maxLife = 0.5;
    r.maxScale = big ? 4 : 2.2;
    r.rise = 0;
  }

  pickupBurst(pos, color) {
    const c = new THREE.Color(color ?? 0xffcf6b);
    for (let i = 0; i < 14; i++) {
      this.sparks.spawn({
        pos: new THREE.Vector3(pos.x, 0.7, pos.z), speed: 3.2, life: 0.55,
        size: 0.35, sizeEnd: 0.02, colorA: new THREE.Color(0xffffff), colorB: c,
        gravity: 1.5, drag: 2.2, alpha: 1
      });
    }
  }

  shockwave(pos, color, maxScale = 5, strength = 1) {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.mesh.visible = true;
    r.mesh.position.set(pos.x, 0.12, pos.z);
    r.mesh.material.color.setHex(color ?? 0xffc070);
    r.mesh.material.opacity = 0.95;
    r.mesh.scale.setScalar(0.7);
    r.life = r.maxLife = 0.55;
    r.maxScale = maxScale;
    r.rise = 0;
    if (strength > 0) this.shake(0.35 * strength);
  }

  portalBurst(pos, color) {
    const c = new THREE.Color(color ?? 0x5ee7ff);
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      this.sparks.spawn({
        pos: new THREE.Vector3(pos.x, 0.2, pos.z),
        dir: new THREE.Vector3(Math.cos(a), 2.6 + Math.random() * 2.5, Math.sin(a)),
        spread: 0.5,
        speed: 4,
        life: 1.2,
        size: 0.4,
        sizeEnd: 0.02,
        colorA: new THREE.Color(0xffffff),
        colorB: c,
        gravity: -1.4,
        drag: 1.2,
        alpha: 1
      });
    }
    this.shockwave(pos, 0x9ff4ff, 6, 0.5);
  }

  spawnText(pos, text, color = '#ffcf6b', scale = 1) {
    const t = this.texts[this.textCursor];
    this.textCursor = (this.textCursor + 1) % this.texts.length;
    const ctx = t.canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 72);
    ctx.font = '800 34px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(4,8,14,0.9)';
    ctx.strokeText(text, 128, 38);
    ctx.fillStyle = color;
    ctx.fillText(text, 128, 38);
    t.texture.needsUpdate = true;
    const w = Math.min(256, ctx.measureText(text).width + 40);
    t.sp.scale.set((w / 256) * 3.2 * scale, 0.9 * scale, 1);
    t.sp.position.set(pos.x, pos.y + 1.6, pos.z);
    t.sp.material.opacity = 1;
    t.baseY = pos.y + 1.6;
    t.life = t.maxLife = 1.25;
    t.vy = 1.1;
    t.sp.visible = true;
  }

  update(dt, time) {
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    this.sparks.update(dt);
    this.smoke.update(dt);

    for (const f of this.flames) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) { f.sp.visible = false; continue; }
      const t = f.life / f.maxLife;
      f.sp.material.opacity = Math.min(1, t * 2.2) * 0.95;
      const sc = f.baseScale * (1 + (1 - t) * f.grow);
      f.sp.scale.set(sc, sc * (1.0 + (1 - t) * 0.4), 1);
      f.sp.position.y += f.rise * dt * 0.55;
    }

    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) { r.mesh.visible = false; continue; }
      const t = 1 - r.life / r.maxLife;
      const sc = 0.7 + (r.maxScale - 0.7) * (1 - Math.pow(1 - t, 2.4));
      r.mesh.scale.setScalar(sc);
      r.mesh.material.opacity = 0.85 * Math.pow(1 - t, 1.6);
      r.mesh.position.y = r.rise + 0.08;
    }

    for (const gf of this.groundFires) {
      if (gf.life <= 0) continue;
      gf.life -= dt;
      if (gf.life <= 0) { gf.mesh.visible = false; continue; }
      const t = 1 - gf.life / gf.maxLife;
      gf.mesh.scale.setScalar(gf.baseScale * (0.7 + t * (1 + gf.grow)));
      gf.mesh.material.opacity = 0.8 * Math.pow(1 - t, 1.25);
    }

    // debris
    let active = 0;
    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) continue;
      d.vel.y -= 14 * dt;
      d.pos.addScaledVector(d.vel, dt);
      if (d.pos.y < 0.12) {
        d.pos.y = 0.12;
        d.vel.y *= -0.42;
        d.vel.x *= 0.7;
        d.vel.z *= 0.7;
      }
      d.rot.x += d.spin.x * dt;
      d.rot.y += d.spin.y * dt;
      d.rot.z += d.spin.z * dt;
      const s = d.scale * Math.min(1, d.life * 2.2);
      this._dummy.position.copy(d.pos);
      this._dummy.rotation.copy(d.rot);
      this._dummy.scale.setScalar(s);
      this._dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(active, this._dummy.matrix);
      active++;
    }
    this.debrisMesh.count = active;
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    for (const L of this.lights) {
      if (L.life <= 0) continue;
      L.life -= dt;
      if (L.life <= 0) { L.light.intensity = 0; continue; }
      const t = L.life / L.maxLife;
      L.light.intensity = L.power * Math.pow(t, 1.4);
    }

    for (const t of this.texts) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) { t.sp.visible = false; continue; }
      const k = 1 - t.life / t.maxLife;
      t.sp.position.y = t.baseY + t.vy * k * 1.4;
      t.sp.material.opacity = k < 0.15 ? k / 0.15 : Math.pow(1 - k, 1.2);
    }

    // dust drift
    const p = this.dustGeo.attributes.position;
    const arr = p.array;
    for (let i = 0; i < this.dustCount; i++) {
      const ph = this.dustPhase[i];
      arr[i * 3] += Math.sin(time * 0.25 + ph) * dt * 0.22;
      arr[i * 3 + 1] += (Math.sin(time * 0.6 + ph * 1.7) * 0.5 + 0.25) * dt * 0.16;
      arr[i * 3 + 2] += Math.cos(time * 0.21 + ph * 1.3) * dt * 0.22;
      if (arr[i * 3 + 1] > 7.2) arr[i * 3 + 1] = 0.3;
      if (arr[i * 3] > 32) arr[i * 3] = -32;
      if (arr[i * 3] < -32) arr[i * 3] = 32;
      if (arr[i * 3 + 2] > 32) arr[i * 3 + 2] = -32;
      if (arr[i * 3 + 2] < -32) arr[i * 3 + 2] = 32;
    }
    p.needsUpdate = true;
    this.dustMat.opacity = 0.24 + Math.sin(time * 0.8) * 0.06;
  }

  dispose() {
    this.sparks.dispose();
    this.smoke.dispose();
    this.scene.remove(this.debrisMesh);
    this.debrisMesh.geometry.dispose();
    this.debrisMesh.material.dispose();
    for (const f of this.flames) { this.scene.remove(f.sp); f.sp.material.dispose(); }
    for (const r of this.rings) { this.scene.remove(r.mesh); r.mesh.geometry.dispose(); r.mesh.material.dispose(); }
    for (const l of this.lights) this.scene.remove(l.light);
    for (const t of this.texts) { this.scene.remove(t.sp); t.sp.material.dispose(); t.texture.dispose(); }
    this.scene.remove(this.dust);
    this.dustGeo.dispose();
    this.dustMat.dispose();
    // ground fire quads
    this.groundFireGeo.dispose();
    for (const gf of this.groundFires) {
      this.scene.remove(gf.mesh);
      gf.mesh.material.dispose();
    }
  }
}
