// BLASTBOUND — main orchestration: renderer, post FX, game state machine.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { createTextures } from './textures.js';
import { Level, THEMES, CELL } from './level.js';
import { Player } from './player.js';
import { Slime, Wisp, Eye, Brute, Bomber, Boss, Projectile } from './enemies.js';
import { Bombs } from './bombs.js';
import { Pickups } from './pickups.js';
import { FX } from './fx.js';
import { AudioEngine } from './audio.js';
import { UI } from './ui.js';
import { RNG, randomSeed, seedLabel } from './rng.js';
import { rollUpgrades, applyUpgrade, UPGRADES } from './upgrades.js';
import { pickModifiers } from './modifiers.js';
import { addInkOutline } from './outline.js';
import { GamepadManager } from './gamepad.js';

// polyfill roundRect for the enemy health bar canvases
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    if (w < 2 * r) r = w / 2;
    if (h < 2 * r) r = h / 2;
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
    return this;
  };
}

const DIR_KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0]
};

// Pulled back from the old 27/20 framing: bigger, maze-like floors need more
// context, and slightly smaller props read better.
const CAM_ISO_Y = 35;
const CAM_ISO_BACK = 26;
const CAM_TOP_Y = 48;

// Detect software rasterizers (SwiftShader / Microsoft Basic Render Driver /
// llvmpipe). Those machines can run the game, but post-processing, MSAA and
// 2048px shadows make it unplayable, so switch to a lightweight profile.
function detectGPU() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return { name: 'none', software: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return { name, software: /swiftshader|basic render driver|llvmpipe|softpipe|software/i.test(name) };
  } catch (err) {
    return { name: 'unknown', software: true };
  }
}

const VignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uTime;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      float ca = length(d) * 0.0026;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + d * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - d * ca).b;

      // ink edges from luminance contrast — the cartoon outline
      vec2 px = 1.35 / uRes;
      float lC = dot(col, vec3(0.299, 0.587, 0.114));
      float lR = dot(texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
      float lL = dot(texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
      float lU = dot(texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb, vec3(0.299, 0.587, 0.114));
      float lD = dot(texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb, vec3(0.299, 0.587, 0.114));
      float edge = smoothstep(0.07, 0.28, abs(lR - lL) + abs(lU - lD));
      col *= 1.0 - edge * 0.38;

      // punchy comic saturation
      float grey = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(grey), col, 1.14);

      float vig = smoothstep(0.95, 0.36, length(d * vec2(1.05, 0.96)));
      col *= mix(0.72, 1.0, vig);
      col += (rand(uv * uRes + fract(uTime) * 137.0) - 0.5) * 0.01;
      gl_FragColor = vec4(col, 1.0);
    }
  `
};

class Game {
  constructor() {
    this.canvas = document.getElementById('game');
    // Packaged QA runs use ?render=0 to exercise game logic without paying the
    // software-rasterizer cost; normal web/desktop launches always render.
    this.noRender = new URLSearchParams(location.search).get('render') === '0';
    this.gpu = detectGPU();
    this.softwareGPU = this.gpu.software;
    this.maxPixelRatio = this.softwareGPU ? 0.72 : 1.7;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas, antialias: !this.softwareGPU, powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxPixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = !this.softwareGPU;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060d0a);
    this.scene.fog = new THREE.Fog(0x0a1410, 55, 140);
    this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 200);
    this.camera.position.set(0, 30, 22);

    this.hemi = new THREE.HemisphereLight(0xbfffe0, 0x1a2618, 0.6);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1cf, 1.7);
    this.sun.position.set(26, 42, 18);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 130;
    this.sun.shadow.camera.left = -34;
    this.sun.shadow.camera.right = 34;
    this.sun.shadow.camera.top = 34;
    this.sun.shadow.camera.bottom = -34;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.025;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    this.ambient = new THREE.AmbientLight(0x334455, 0.25);
    this.scene.add(this.ambient);
    this.fill = new THREE.DirectionalLight(0x5ee7ff, 0.35);
    this.fill.position.set(-26, 20, -22);
    this.scene.add(this.fill);

    this.textures = createTextures(this.renderer);
    this.audio = new AudioEngine();
    this.fx = new FX(this.scene, this.textures, this.camera);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.6, 0.85
    );
    this.outputPass = new OutputPass();
    this.bloom.enabled = !this.softwareGPU;
    this.vignette = new ShaderPass(VignetteShader);
    this.vignette.renderToScreen = true;
    this.vignette.uniforms.uRes.value.set(window.innerWidth, window.innerHeight);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.vignette);

    this.ui = new UI(this);
    this.ui.showLoading(false);

    this.state = 'title';
    this.seed = randomSeed();
    this.ui.setSeed(seedLabel(this.seed));
    this.ownedUpgrades = {};
    this.gold = 0;
    this.kills = 0;
    this.runTime = 0;
    this.floor = 1;
    this.floorTime = 0;
    this.floorMods = [];
    this.enemyHpMult = 1;
    this.enemySpeedMult = 1;
    this.goldBonus = 0;
    this.floorFuseMult = 1;
    this.bounty = false;
    this.lastThemeIdx = -1;
    this.enemies = [];
    this.projectiles = [];
    this.enemyWaves = [];
    this.waveIndex = -1;
    this.wavePending = 0;
    this.enemyTotal = 0;
    this.bombs = null;
    this.pickups = null;
    this.player = null;
    this.level = null;
    this.theme = THEMES[0];
    this.boss = null;
    this.rerollCount = 0;
    this.upgradeMode = 'floor';
    this.camLook = new THREE.Vector3(0, 0.5, 0);
    this.viewMode = 'iso';
    this.viewT = 0;
    this.camPan = new THREE.Vector3();
    this.clickPath = [];
    this.dragging = false;
    this.dragMoved = 0;
    this.dragStart = { x: 0, y: 0 };
    this.lastPointer = { x: 0, y: 0 };
    this.userPanning = false;
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.rayHit = new THREE.Vector3();
    this.clickMarker = this.createClickMarker();
    this.navDist = null;
    this.navTimer = 0;
    this.hazardTimer = 0;
    this.fireTimer = 0;
    this.checkTimer = 0;
    this.deathT = 0;
    this.portalReadyAt = 0;
    this.stats = { bombsUsed: 0, blocks: 0, enemyBombs: 0 };
    this._lastBreakSfx = 0;
    this.lootRng = new RNG(this.seed ^ 0x5bd1e995);
    this.showcaseAngle = 0;
    this.floorToken = 0;

    this.input = { keys: new Set(), dir: { x: 0, z: 0 }, padDir: { x: 0, z: 0 }, order: [] };
    this.gamepad = new GamepadManager(this);
    this.bindInput();
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    // A failed showcase must never take the whole boot down: the menu UI is already
    // bound, so retry once and keep the title usable.
    try {
      this.buildShowcase();
    } catch (err) {
      console.warn('showcase build failed, retrying', err);
      try {
        this.buildShowcase();
      } catch (err2) {
        console.error('showcase build failed twice', err2);
        this.ui.toast('场景加载失败 · 请刷新页面', 'red', 6000);
      }
    }
    this.clock = new THREE.Clock();
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);

    window.__blastbound = this;
    this.debug = {
      killAll: () => this.debugKillAll(),
      addGold: (n) => { this.gold += n; this.ui.updateHud(); },
      nextFloor: () => { if (this.state === 'playing') { this.ui.hideUpgrade(); this.startFloor(this.floor + 1); } },
      relic: () => { if (this.state === 'playing') this.openRelicUpgrade(); },
      god: () => { if (this.player) { this.player.stats.maxHp = 99; this.player.stats.hp = 99; this.ui.updateHud(); } },
      reveal: () => { this.ui.toast('debug: ' + this.enemies.filter(e => !e.dead).length + ' enemies'); },
      upgrades: UPGRADES
    };
  }

  // ═════════════════════════════ input ═════════════════════════════
  bindInput() {
    const addDir = (code) => {
      if (!DIR_KEYS[code]) return;
      if (!this.input.order.includes(code)) this.input.order.push(code);
      this.updateInputDir();
    };
    const removeDir = (code) => {
      this.input.order = this.input.order.filter((c) => c !== code);
      this.updateInputDir();
    };

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (DIR_KEYS[code] || code === 'Space') e.preventDefault();
      this.audio.ensure();
      if (DIR_KEYS[code]) {
        this.clearClickPath();
        addDir(code);
        return;
      }
      if (e.repeat) return;
      if (code === 'Space') this.placeBomb();
      else if (code === 'KeyE') this.remoteDetonate();
      else if (code === 'KeyV') this.toggleView();
      else if (code === 'KeyC') { this.camPan.set(0, 0, 0); }
      else if (code === 'KeyP' || code === 'Escape') {
        if (this.state === 'playing' || this.state === 'paused') this.togglePause();
      } else if (code === 'KeyM') {
        const muted = this.audio.toggleMute();
        this.ui.refreshMute(muted);
      } else if (code === 'F11') {
        this.toggleDesktopFullscreen();
      } else if (code === 'KeyR') {
        if (this.state === 'upgrade') this.rerollUpgrade();
        else if (this.state === 'gameover') this.startRun();
      } else if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') {
        if (this.state === 'upgrade') {
          const i = Number(code.slice(-1)) - 1;
          const st = this.ui.upgradeState;
          if (st && st.offer && st.offer[i]) this.chooseUpgrade(st.offer[i]);
        }
      } else if (code === 'Enter') {
        if (this.state === 'title') this.startRun();
        else if (this.state === 'gameover') this.startRun();
      }
    }, { passive: false });

    window.addEventListener('keyup', (e) => {
      removeDir(e.code);
    });
    window.addEventListener('blur', () => {
      this.input.order = [];
      this.updateInputDir();
      if (this.state === 'playing') this.togglePause(true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.togglePause(true);
    });
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvas.addEventListener('pointercancel', () => { this.dragging = false; this.canvas.style.cursor = ''; });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', () => this.audio.ensure());
    document.addEventListener('click', () => this.audio.ensure(), { once: true });
  }

  // ═════════════════════════════ camera & pointer ═════════════════════════════
  createClickMarker() {
    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x8feaff, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.71, 36), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    group.add(ring);
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.14, 20),
      new THREE.MeshBasicMaterial({
        color: 0xd6faff, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
      })
    );
    dot.rotation.x = -Math.PI / 2;
    dot.position.y = 0.061;
    group.add(dot);
    group.visible = false;
    this.scene.add(group);
    this.clickMarkerRing = ring;
    this.clickMarkerDot = dot;
    return group;
  }

  toggleDesktopFullscreen() {
    const tauri = window.__TAURI_INTERNALS__;
    if (tauri && typeof tauri.invoke === 'function') {
      tauri.invoke('toggle_fullscreen').catch(() => {});
      return;
    }
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  toggleView() {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.viewMode = this.viewMode === 'iso' ? 'top' : 'iso';
    this.audio.play('select');
    this.ui.toast(this.viewMode === 'top' ? '俯视角 · 按 V 切回' : '斜俯视角', 'cyan', 1400);
  }

  onPointerDown(e) {
    if (e.button !== 0 || this.state !== 'playing') return;
    this.dragging = true;
    this.userPanning = false;
    this.dragMoved = 0;
    this.dragStart = { x: e.clientX, y: e.clientY };
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.canvas.classList.add('dragging');
    this.audio.ensure();
  }

  onPointerMove(e) {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.dragMoved += Math.abs(dx) + Math.abs(dy);
    if (this.dragMoved < 5) return;
    this.userPanning = true;
    const dist = this.camera.position.distanceTo(this.camLook);
    const factor = (2 * dist * Math.tan((this.camera.fov * Math.PI) / 360) / window.innerHeight) * 1.15;
    this.camPan.x -= dx * factor;
    this.camPan.z -= dy * factor * 1.2;
    const limX = this.level ? Math.max(4, this.level.cols * CELL * 0.5) : 20;
    const limZ = this.level ? Math.max(4, this.level.rows * CELL * 0.5) : 20;
    this.camPan.x = Math.max(-limX, Math.min(limX, this.camPan.x));
    this.camPan.z = Math.max(-limZ, Math.min(limZ, this.camPan.z));
  }

  onPointerUp(e) {
    if (!this.dragging) return;
    this.dragging = false;
    this.canvas.classList.remove('dragging');
    if (this.state !== 'playing') return;
    if (!this.userPanning && this.dragMoved < 6) {
      this.startClickMove(e.clientX, e.clientY);
    }
  }

  screenToCell(clientX, clientY) {
    if (!this.level) return null;
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera({ x: nx, y: ny }, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.rayHit);
    if (!hit) return null;
    return this.level.worldToCell(hit.x, hit.z);
  }

  nearestWalkable(cell, maxR = 2) {
    if (!cell || !this.level) return null;
    const lvl = this.level;
    const ok = (x, z) => {
      if (!lvl.inBounds(x, z)) return false;
      if (!lvl.isWalkable(x, z) || lvl.isHazard(x, z)) return false;
      if (this.bombs && this.bombs.bombAt(x, z)) return false;
      return true;
    };
    if (ok(cell.x, cell.z)) return { x: cell.x, z: cell.z };
    for (let r = 1; r <= maxR; r++) {
      let best = null, bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (!ok(cell.x + dx, cell.z + dz)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) { bestD = d; best = { x: cell.x + dx, z: cell.z + dz }; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  startClickMove(clientX, clientY) {
    const hit = this.screenToCell(clientX, clientY);
    if (!hit) return;
    const target = this.nearestWalkable(hit, 2);
    if (!target) {
      this.audio.play('beep', { pitch: 180 });
      return;
    }
    const path = this.findPath(target.x, target.z);
    if (!path) {
      this.audio.play('beep', { pitch: 220 });
      this.showClickMarker(this.level.cellToWorld(target.x, target.z, 0), false);
      return;
    }
    this.clickPath = path;
    this.showClickMarker(this.level.cellToWorld(target.x, target.z, 0), true);
    if (path.length) this.audio.play('select');
  }

  showClickMarker(worldPos, ok) {
    this.clickMarker.visible = true;
    this.clickMarker.position.set(worldPos.x, 0.02, worldPos.z);
    const color = ok ? 0x8feaff : 0xff5a6e;
    this.clickMarkerRing.material.color.setHex(color);
    this.clickMarkerDot.material.color.setHex(color);
    this.clickMarkerTimer = 2.5;
  }

  clearClickPath() {
    this.clickPath.length = 0;
    if (this.clickMarker) {
      this.clickMarker.visible = false;
      this.clickMarkerTimer = 0;
    }
  }

  findPath(tx, tz) {
    const lvl = this.level;
    const p = this.player;
    if (!lvl || !p) return null;
    if (!lvl.isWalkable(tx, tz) || lvl.isHazard(tx, tz)) return null;
    if (this.bombs && this.bombs.bombAt(tx, tz)) return null;
    const n = lvl.cols * lvl.rows;
    const dist = new Int32Array(n).fill(-1);
    const start = lvl.idx(tx, tz);
    dist[start] = 0;
    const q = [start];
    let head = 0;
    const blocked = (x, z) => {
      if (!lvl.isWalkable(x, z) || lvl.isHazard(x, z)) return true;
      if (this.bombs && this.bombs.bombAt(x, z)) return true;
      return false;
    };
    while (head < q.length) {
      const ci = q[head++];
      const x = ci % lvl.cols, z = (ci / lvl.cols) | 0;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (!lvl.inBounds(nx, nz) || blocked(nx, nz)) continue;
        const ni = lvl.idx(nx, nz);
        if (dist[ni] !== -1) continue;
        dist[ni] = dist[ci] + 1;
        q.push(ni);
      }
    }
    let cur = lvl.idx(p.cell.x, p.cell.z);
    if (dist[cur] < 0) return null;
    const path = [];
    let guard = 0;
    while (cur !== start && guard++ < 500) {
      const x = cur % lvl.cols, z = (cur / lvl.cols) | 0;
      let next = -1;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (!lvl.inBounds(nx, nz)) continue;
        const ni = lvl.idx(nx, nz);
        if (dist[ni] === dist[cur] - 1) { next = ni; break; }
      }
      if (next < 0) return null;
      path.push({ x: next % lvl.cols, z: (next / lvl.cols) | 0 });
      cur = next;
    }
    return path;
  }

  nextPathDir() {
    if (!this.clickPath.length) return null;
    const p = this.player;
    if (!p) return null;
    const next = this.clickPath[0];
    if (next.x === p.cell.x && next.z === p.cell.z) {
      this.clickPath.shift();
      if (!this.clickPath.length) this.clearClickPath();
      return this.nextPathDir();
    }
    const dx = next.x - p.cell.x, dz = next.z - p.cell.z;
    if (Math.abs(dx) + Math.abs(dz) !== 1) { this.clearClickPath(); return null; }
    if (!this.level.isWalkable(next.x, next.z) || this.level.isHazard(next.x, next.z) ||
        (this.bombs && this.bombs.bombAt(next.x, next.z))) {
      this.clearClickPath();
      return null;
    }
    return { x: dx, z: dz };
  }

  updateInputDir() {
    const order = this.input.order;
    if (!order.length) { this.input.dir = { x: 0, z: 0 }; return; }
    const last = DIR_KEYS[order[order.length - 1]];
    this.input.dir = { x: last[0], z: last[1] };
  }

  getMoveDir() {
    const kd = this.input.dir;
    if (kd.x !== 0 || kd.z !== 0) return kd;
    const pd = this.input.padDir;
    if (pd && (pd.x !== 0 || pd.z !== 0)) return pd;
    return this.nextPathDir() || { x: 0, z: 0 };
  }

  // ═════════════════════════════ boot / title ═════════════════════════════
  buildShowcase() {
    this.disposeWorld();
    this.clearClickPath();
    this.floorMods = [];
    this.enemyWaves = [];
    this.waveIndex = -1;
    this.wavePending = 0;
    this.ui.setMods([]);
    this.ui.setWave(0, 0);
    const theme = THEMES[Math.floor(Math.random() * THEMES.length)];
    this.theme = theme;
    this.applyTheme(theme);
    const rng = new RNG(randomSeed());
    this.level = new Level(this.scene, this.textures, theme);
    this.level.generate(rng, 1 + Math.floor(Math.random() * 7), { showcase: true });
    this.level.setPortalActive(true);
    this.enemies = [];
    this.projectiles = [];
    this.pickups = null;
    this.bombs = null;
    this.showcaseAngle = Math.random() * Math.PI * 2;
    this.scene.fog = new THREE.Fog(theme.fog, 50, 142);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(Math.cos(this.showcaseAngle) * 30, 26, Math.sin(this.showcaseAngle) * 30);
    this.camera.lookAt(0, 1, 0);
  }

  applyTheme(theme) {
    this.scene.background.setHex(theme.bg);
    this.scene.fog = new THREE.Fog(theme.fog, 58, 150);
    this.hemi.color.setHex(theme.hemiSky);
    this.hemi.groundColor.setHex(theme.hemiGround);
    this.hemi.intensity = theme.hemiInt * 0.82;
    this.sun.color.setHex(theme.sunColor);
    this.sun.intensity = theme.sunInt * 1.06;
    this.ambient.color.setHex(0x2a3140);
    this.ambient.intensity = 0.2;
    this.fill.color.setHex(theme.accent2);
    this.fill.intensity = 0.3;
    this.fx.setTheme(theme);
    this.ui.el.lowhp.style.boxShadow = '';
  }

  startRun() {
    this.audio.ensure();
    this.floorToken++;
    this.ui.showLoading(false);
    this.disposeWorld();
    if (this.player) { this.player.dispose(); this.player = null; }

    this.seed = randomSeed();
    this.ui.setSeed(seedLabel(this.seed));
    this.lootRng = new RNG((this.seed ^ 0x5bd1e995) >>> 0);
    this.ownedUpgrades = {};
    this.gold = 0;
    this.kills = 0;
    this.runTime = 0;
    this.floor = 1;
    this.stats = { bombsUsed: 0, blocks: 0, enemyBombs: 0 };
    this.portalReadyAt = 0;
    this.ui.setMods([]);
    this.ui.setWave(0, 0);
    this.clearClickPath();
    this.camPan.set(0, 0, 0);
    this.ui.hideGameOver();
    this.ui.hideUpgrade();
    this.ui.showPause(false);
    this.ui.showTitle(false);
    this.ui.showHud(true);
    this.ui.hideBoss();
    this.ui.updateHud();

    this.player = new Player(this);
    this.fx.trauma = 0;
    this.state = 'playing';
    this.startFloor(1, { first: true });
    this.audio.startMusic();
    this.ui.toast('WASD 移动 · SPACE 放置炸弹 · 清空所有波次开启传送门', 'cyan', 4200);
  }

  toTitle() {
    this.floorToken++;
    this.state = 'title';
    this.audio.stopMusic();
    if (this.player) { this.player.dispose(); this.player = null; }
    this.disposeWorld();
    this.ui.showHud(false);
    this.ui.hideUpgrade();
    this.ui.hideGameOver();
    this.ui.showPause(false);
    this.ui.hideBoss();
    this.ui.showTitle(true);
    this.buildShowcase();
  }

  // ═════════════════════════════ floor lifecycle ═════════════════════════════
  startFloor(n, opts = {}) {
    this.disposeWorld();
    this.floor = n;
    this.floorTime = 0;
    this.rerollCount = 0;
    this.clearClickPath();
    this.camPan.set(0, 0, 0);
    this.isBossFloor = n % 5 === 0;
    const themeRng = new RNG(this.seed).fork('theme-' + n);
    let themeIdx = n === 1 ? 0 : themeRng.int(0, THEMES.length - 1);
    if (n > 1 && themeIdx === this.lastThemeIdx) themeIdx = (themeIdx + 1) % THEMES.length;
    this.lastThemeIdx = themeIdx;
    this.theme = THEMES[themeIdx];
    this.applyTheme(this.theme);

    // per-floor anomalies reshape the run
    this.floorMods = pickModifiers(new RNG(this.seed).fork('mods-' + n), n);
    const modSet = new Set(this.floorMods.map((m) => m.id));
    this.enemyHpMult = modSet.has('swarm') ? 0.85 : 1;
    this.enemySpeedMult = modSet.has('frenzy') ? 1.2 : 1;
    this.goldBonus = modSet.has('greed') ? 2 : 0;
    this.floorFuseMult = modSet.has('volatile') ? 0.75 : 1;
    this.bounty = modSet.has('bounty');

    const lvlRng = new RNG(this.seed).fork('level-' + n);
    this.level = new Level(this.scene, this.textures, this.theme);
    this.level.generate(lvlRng, n, {
      boss: this.isBossFloor,
      enemyCountMult: modSet.has('swarm') ? 1.45 : 1,
      hazardBonus: modSet.has('inferno') ? 0.06 : 0,
      eliteBonus: modSet.has('elite') ? 0.15 : 0
    });
    this.bombs = new Bombs(this);
    this.pickups = new Pickups(this);
    this.enemies = [];
    this.projectiles = [];
    this.boss = null;
    this.enemyWaves = this.buildEnemyWaves(this.level.enemySpawns);
    this.waveIndex = -1;
    this.wavePending = 0;
    this.enemyTotal = this.enemyWaves.reduce((sum, wave) => sum + wave.length, 0);

    // sun shadow frustum covers this floor
    const span = Math.min(76, Math.max(this.level.cols, this.level.rows) * CELL * 0.62 + 10);
    this.sun.position.set(span * 0.6, span * 1.15, span * 0.45);
    const cam = this.sun.shadow.camera;
    cam.left = -span; cam.right = span; cam.top = span; cam.bottom = -span;
    cam.far = span * 3.4;
    cam.updateProjectionMatrix();
    this.sun.target.position.set(0, 0, 0);

    this.player.spawnAt(this.level.spawn, this.level.spawnW);
    this.player.onFloorStart(true);

    this.spawnNextWave(true);
    if (this.isBossFloor) {
      this.boss = new Boss(this, this.level.bossSpawn);
      this.enemies.push(this.boss);
      this.ui.toast(`首领出现 · ${this.boss.name}`, 'red', 3600);
    } else {
      this.ui.hideBoss();
    }

    for (const fp of this.level.freePickups) {
      this.pickups.spawn(fp, fp.type, { value: fp.value, scatter: 0.5 });
    }

    this.navDist = this.level.bfsFrom(this.player.cell.x, this.player.cell.z);
    this.ui.setFloor(n, this.theme, this.remainingEnemies());
    this.ui.setMods(this.floorMods);
    this.ui.updateHud();
    this.ui.updateEnemies(this.remainingEnemies());
    this.ui.floorBanner(n, this.theme);
    this.floorPopT = 2.6;
    this.ui.el.lowhp.classList.remove('on');
    if (this.floorMods.length) {
      const txt = this.floorMods.map((m) => `${m.icon} ${m.name}`).join(' + ');
      const desc = this.floorMods.map((m) => m.desc).join('；');
      this.ui.toast(`本层异常 · ${txt} — ${desc}`, 'gold', 4200);
    }

    // snap camera
    const target = this.player.pos.clone();
    this.camLook.set(target.x, 0.6, target.z);
    this.viewT = this.viewMode === 'top' ? 1 : 0;
    this.camera.up.set(0, 1 - this.viewT, -this.viewT).normalize();
    this.camera.position.set(
      target.x,
      this.viewMode === 'top' ? this.topCameraHeight() : CAM_ISO_Y,
      target.z + (this.viewMode === 'top' ? 0.02 : CAM_ISO_BACK)
    );
    this.camera.lookAt(this.camLook);
    this.fx.trauma = 0;
    this.state = 'playing';
    this.portalReadyAt = 0;
    this.hazardTimer = 0;
    this.fireTimer = 0;
    if (!this.audio.musicOn) this.audio.startMusic();
  }

  disposeWorld() {
    // Detach the old owners first so a partially failed dispose can never leave the
    // game pointing at a half-destroyed world.
    const bombs = this.bombs;
    this.bombs = null;
    if (bombs) { try { bombs.dispose(); } catch (err) { console.warn('bombs dispose', err); } }

    const pickups = this.pickups;
    this.pickups = null;
    if (pickups) { try { pickups.dispose(); } catch (err) { console.warn('pickups dispose', err); } }

    const enemies = this.enemies;
    this.enemies = [];
    for (const e of enemies) {
      try { e.dispose(); } catch (err) { console.warn('enemy dispose', err); }
    }

    const projectiles = this.projectiles;
    this.projectiles = [];
    for (const p of projectiles) {
      try {
        if (p.group) this.scene.remove(p.group);
        if (p.core) {
          if (p.core.geometry) p.core.geometry.dispose();
          if (p.core.material) p.core.material.dispose();
        }
        if (p.glow && p.glow.material) p.glow.material.dispose();
      } catch (err) { console.warn('projectile dispose', err); }
    }

    const level = this.level;
    this.level = null;
    if (level) { try { level.dispose(); } catch (err) { console.warn('level dispose', err); } }
    this.boss = null;
  }

  aliveEnemies() {
    return this.enemies.filter((e) => !e.dead).length;
  }

  remainingEnemies() {
    let n = this.aliveEnemies();
    if (this.enemyWaves) {
      for (let i = this.waveIndex + 1; i < this.enemyWaves.length; i++) n += this.enemyWaves[i].length;
    }
    return n;
  }

  // Split the floor's spawn list into 1-3 escalating waves. Boss floors stay a
  // single wave so the boss fight keeps its own pacing.
  buildEnemyWaves(spawns) {
    const list = spawns.slice();
    if (this.isBossFloor || list.length <= 1) return [list];
    const rng = new RNG(this.seed).fork('waves-' + this.floor);
    let count = 1;
    if (rng.chance(this.floor >= 5 ? 0.8 : this.floor >= 2 ? 0.55 : 0.35)) count++;
    if (this.floor >= 4 && rng.chance(this.floor >= 8 ? 0.65 : 0.35)) count++;
    // Keep huge late-game floors from dumping 30+ enemies in a single instant.
    if (list.length >= 14) count = Math.max(count, 2);
    if (list.length >= 30) count = Math.max(count, 3);
    count = Math.min(3, count, list.length);

    const weights = count === 1 ? [1] : count === 2 ? [0.6, 0.4] : [0.45, 0.3, 0.25];
    const waves = [];
    const total = list.length;
    let left = total;
    for (let i = 0; i < count; i++) {
      const wavesLeft = count - i - 1;
      const want = Math.max(1, Math.round(total * weights[i]));
      const take = Math.max(1, Math.min(left - wavesLeft, want));
      waves.push(list.splice(0, take));
      left -= take;
    }
    if (list.length) waves[waves.length - 1].push(...list);
    return waves;
  }

  findWaveSpawn(preferred, rng) {
    const level = this.level;
    if (!level || !this.player) return preferred;
    const p = this.player.cell;
    const minFromPlayer = 5;
    const open = (x, z) => {
      if (!level.isWalkable(x, z) || level.isHazard(x, z) || level.isVoid(x, z)) return false;
      if (this.bombs && this.bombs.bombAt(x, z)) return false;
      if (x === p.x && Math.abs(z - p.z) < 2) return false;
      if (z === p.z && Math.abs(x - p.x) < 2) return false;
      if (Math.abs(x - p.x) + Math.abs(z - p.z) < minFromPlayer) return false;
      for (const e of this.enemies) {
        if (!e.dead && e.cell.x === x && e.cell.z === z) return false;
      }
      return true;
    };
    for (let r = 0; r <= 6; r++) {
      const ring = [];
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = preferred.x + dx, z = preferred.z + dz;
          if (open(x, z)) ring.push({ x, z });
        }
      }
      if (ring.length) return ring[rng.int(0, ring.length - 1)];
    }
    // Late fallback: any far cell on the floor.
    const far = [];
    for (let z = 1; z < level.rows - 1; z++) {
      for (let x = 1; x < level.cols - 1; x++) {
        if (open(x, z)) far.push({ x, z });
      }
    }
    if (far.length) return far[rng.int(0, far.length - 1)];
    return preferred;
  }

  spawnNextWave(first = false) {
    if (!this.enemyWaves || this.waveIndex >= this.enemyWaves.length - 1) return 0;
    let spawned = 0;
    let guard = 0;
    while (spawned === 0 && this.waveIndex < this.enemyWaves.length - 1 && guard++ < 3) {
      this.waveIndex++;
      const wave = this.enemyWaves[this.waveIndex] || [];
      const rng = new RNG(this.seed).fork(`wavespawn-${this.floor}-${this.waveIndex}`);
      for (const s of wave) {
        const cell = this.findWaveSpawn(s, rng);
        const e = this.spawnEnemyAt(s.type, cell, { elite: s.elite, instant: false });
        if (e) spawned++;
      }
    }
    this.wavePending = 0;
    this.ui.setWave(this.waveIndex + 1, this.enemyWaves.length);
    this.ui.updateEnemies(this.remainingEnemies());
    if (this.enemyWaves.length > 1) {
      if (first) {
        this.ui.toast(`第 1/${this.enemyWaves.length} 波 · 清空后仍有增援`, 'cyan', 2600);
      } else if (spawned > 0) {
        this.audio.play('charge');
        this.fx.shake(0.12);
        this.ui.toast(`第 ${this.waveIndex + 1}/${this.enemyWaves.length} 波 · ${spawned} 只敌人出现`, 'red', 2400);
      }
    }
    return spawned;
  }

  // ═════════════════════════════ spawn helpers ═════════════════════════════
  spawnEnemyAt(type, cell, opts = {}) {
    const Map_ = { slime: Slime, wisp: Wisp, eye: Eye, brute: Brute, bomber: Bomber };
    const Cls = Map_[type];
    if (!Cls) return null;
    // find a free nearby cell if the target is occupied or unsafe
    let target = { ...cell };
    const safe = (x, z) => {
      if (!this.level.isWalkable(x, z) || this.level.isHazard(x, z)) return false;
      if (this.bombs && this.bombs.bombAt(x, z)) return false;
      if (this.player && this.player.cell.x === x && this.player.cell.z === z) return false;
      return true;
    };
    if (!safe(target.x, target.z)) {
      outer: for (let r = 1; r <= 3; r++) {
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          const x = cell.x + dx, z = cell.z + dz;
          if (safe(x, z)) { target = { x, z }; break outer; }
        }
      }
    }
    const e = new Cls(this, target, opts);
    this.enemies.push(e);
    return e;
  }

  spawnProjectile(pos, dir, opts) {
    const p = new Projectile(this, pos, dir, opts);
    this.projectiles.push(p);
    return p;
  }

  removeProjectile(p) {
    const i = this.projectiles.indexOf(p);
    if (i >= 0) this.projectiles.splice(i, 1);
  }

  destroyProjectilesInCells(cells) {
    for (const p of [...this.projectiles]) {
      const c = this.level.worldToCell(p.pos.x, p.pos.z);
      if (cells.some((cc) => cc.x === c.x && cc.z === c.z)) p.kill(true);
    }
  }

  panFor(pos) {
    if (!this.player) return 0;
    return Math.max(-0.6, Math.min(0.6, (pos.x - this.player.pos.x) / 26));
  }

  // ═════════════════════════════ combat ═════════════════════════════
  placeBomb() {
    if (this.state !== 'playing' || !this.player || this.player.dead) return;
    if (this.player.placeCooldown > 0) return;
    const p = this.player;
    if (this.bombs.countPlayerBombs() >= p.stats.bombs) {
      this.audio.play('beep', { pitch: 220 });
      return;
    }
    const ok = this.bombs.placePlayerBomb(p.cell, p.stats);
    if (ok) {
      p.placeSquash();
      p.placeCooldown = 0.14;
      this.audio.play('place', { pan: this.panFor(p.pos) });
      this.rumble(0.16, 60);
      this.ui.updateHud();
      if (p.stats.remote) this.ui.toast('遥控炸弹已布置 · 按 E 引爆', 'cyan', 1800);
    } else {
      this.audio.play('beep', { pitch: 240 });
    }
  }

  remoteDetonate() {
    if (this.state !== 'playing' || !this.bombs) return;
    const n = this.bombs.detonateRemote();
    if (n === 0) this.audio.play('beep', { pitch: 180 });
  }

  blastDamage(cells, damage, opts = {}) {
    if (!cells.length) return;
    const px = this.player ? this.player.pos : null;
    if (px && !this.player.dead) {
      let hit = false;
      for (const c of cells) {
        const w = c.world || this.level.cellToWorld(c.x, c.z, 0);
        const dx = w.x - px.x, dz = w.z - px.z;
        if (dx * dx + dz * dz < 1.45 * 1.45) { hit = true; break; }
      }
      if (hit) this.player.damage(Math.min(1, damage));
    }
    for (const e of this.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      for (const c of cells) {
        const w = c.world || this.level.cellToWorld(c.x, c.z, 0);
        const dx = w.x - e.pos.x, dz = w.z - e.pos.z;
        const reach = 1.35 + e.radius * 0.55;
        if (dx * dx + dz * dz < reach * reach) {
          const dealt = e.isBoss ? damage * 2 : damage;
          e.hit(dealt, 'bomb');
          this.fx.spawnText(new THREE.Vector3(e.pos.x, 1.6, e.pos.z), `-${dealt}`, '#ffb0b8', 0.75);
          break;
        }
      }
    }
    // lingering fires hurt on their own tick
  }

  destroyBlockAt(x, z, source = '', depth = 0) {
    if (!this.level || this.level.grid[this.level.idx(x, z)] !== 2) return false;
    const world = this.level.cellToWorld(x, z, 0.9);
    const res = this.level.removeBlock(x, z);
    if (!res) return false;
    this.stats.blocks++;
    this.fx.blockBreak(world, this.theme.blockTint);
    const now = performance.now();
    if (now - this._lastBreakSfx > 55) {
      this._lastBreakSfx = now;
      this.audio.play('blockBreak', { pan: this.panFor(world) });
    }
    this.fx.shake(0.05);
    if (res.loot) {
      if (res.loot.type === 'relic') {
        this.pickups.spawn({ x, z }, 'relic', { scatter: 0.2 });
        this.fx.spawnText(world, '遗物！', '#e6ccff', 1.1);
        this.audio.play('portal');
      } else {
        this.pickups.spawn({ x, z }, res.loot.type, { value: res.loot.value ?? 1, scatter: 0.45 });
      }
    }
    if (res.gold) {
      this.pickups.spawn({ x, z }, 'coin', { value: 3 + this.player.stats.luck, scatter: 0.6 });
      this.ui.toast('金色宝箱！', 'gold', 1700);
      this.fx.shake(0.15);
    }
    if (res.barrel && depth < 3) {
      this.explodeBarrel(x, z, depth);
    }
    this.navDirty = true;
    return true;
  }

  explodeBarrel(x, z, depth = 0) {
    const lvl = this.level;
    if (!lvl) return;
    const cells = [{ x, z, world: lvl.cellToWorld(x, z, 0) }];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (!lvl.inBounds(nx, nz) || lvl.isWall(nx, nz) || lvl.isVoid(nx, nz)) continue;
      cells.push({ x: nx, z: nz, world: lvl.cellToWorld(nx, nz, 0) });
    }
    for (const c of cells) {
      this.fx.explosionCell(c.world, 0xff8a2a, depth === 0, c.x === x && c.z === z);
    }
    this.audio.play('explosion', { big: depth === 0 });
    this.shakeIfNear(lvl.cellToWorld(x, z, 0), 0.4);
    this.blastDamage(cells, 1, { fromPlayer: false });
    for (const c of cells) {
      if (this.level.isBlock(c.x, c.z)) this.destroyBlockAt(c.x, c.z, 'barrel', depth + 1);
    }
  }

  onEnemyKilled(enemy, source) {
    if (enemy._counted) return;
    enemy._counted = true;
    this.kills++;
    const isElite = enemy.elite;
    this.fx.enemyDeath(enemy.pos, enemy.color || 0xff6a6a, isElite);
    this.audio.play('enemyDie', { pan: this.panFor(enemy.pos) });
    this.dropLoot(enemy);
    this.ui.updateHud();
    this.ui.updateEnemies(this.remainingEnemies());
  }

  dropLoot(enemy) {
    const cell = enemy.cell;
    const luck = this.player ? this.player.stats.luck : 0;
    const rng = this.lootRng;
    const dropAt = (type, value, radius = 1) => {
      const cellOpts = [{ ...cell }];
      for (let r = 1; r <= radius; r++) {
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const x = cell.x + dx, z = cell.z + dz;
          if (this.level.isWalkable(x, z)) cellOpts.push({ x, z });
        }
      }
      const c = rng.pick(cellOpts);
      this.pickups.spawn(c, type, { value, scatter: 0.6 });
    };
    const elite = enemy.elite;
    const coinValue = (elite ? 3 : 1) + (rng.chance(0.4) ? 1 : 0) + luck;
    dropAt('coin', coinValue);
    if (this.bounty) dropAt('coin', 2);
    if (rng.chance(0.07 + luck * 0.02)) dropAt('heart', 1);
    if (rng.chance(0.1 + luck * 0.02)) dropAt('bomb', 1);
    if (rng.chance(0.1 + luck * 0.02)) dropAt('blast', 1);
    if (rng.chance(0.08 + luck * 0.015)) dropAt('speed', 1);
    if (elite) {
      dropAt('coin', coinValue + 2);
      if (rng.chance(0.25)) dropAt('heart', 1);
    }
  }

  onBossKilled(boss) {
    this.kills++;
    this.fx.shake(1);
    this.fx.enemyDeath(boss.pos, 0xff5a6e, true);
    this.fx.shockwave(boss.pos, 0xffcf6b, 14, 1);
    for (let i = 0; i < 4; i++) {
      setTimeout(() => {
        if (this.state === 'playing' || this.state === 'upgrade') {
          this.fx.explosionCell(boss.pos.clone().add(new THREE.Vector3(
            (Math.random() - 0.5) * 3, 0, (Math.random() - 0.5) * 3
          )), this.theme.accent, true);
        }
      }, i * 120);
    }
    this.audio.play('explosion', { big: true });
    this.audio.play('levelClear');
    // loot shower
    const spots = [];
    for (let r = 1; r <= 3; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const x = boss.cell.x + dx, z = boss.cell.z + dz;
        if (this.level.isWalkable(x, z)) spots.push({ x, z });
      }
    }
    const rng = this.lootRng;
    for (let i = 0; i < 10; i++) {
      const c = rng.pick(spots);
      this.pickups.spawn(c, 'coin', { value: 3, scatter: 0.8 });
    }
    const kinds = ['heart', 'heart', 'bomb', 'blast', 'speed', 'relic'];
    for (const k of kinds) {
      const c = rng.pick(spots);
      this.pickups.spawn(c, k, { scatter: 0.9 });
    }
    this.ui.updateEnemies(this.remainingEnemies());
    this.ui.toast('首领已被击败！', 'gold', 3000);
    this.openPortal();
  }

  onPickupCollected(type, value, pos) {
    const p = this.player;
    if (!p) return;
    const st = p.stats;
    if (type === 'coin') {
      const add = value + st.luck + (this.goldBonus || 0);
      this.gold += add;
      this.audio.play('coin');
      this.fx.spawnText(pos, `+${add}`, '#ffcf6b', 0.85);
      this.ui.updateHud();
      return;
    }
    this.audio.play('pickup');
    if (type === 'heart') {
      if (p.heal(1)) {
        this.fx.spawnText(pos, '+1 ♥', '#ff7a90', 0.9);
        this.audio.play('heal');
      } else {
        this.gold += 4 + st.luck;
        this.fx.spawnText(pos, `满血 +${4 + st.luck}金`, '#ffcf6b', 0.8);
      }
    } else if (type === 'bomb') {
      st.bombs += 1;
      this.fx.spawnText(pos, '炸弹 +1', '#9fe8ff', 0.9);
    } else if (type === 'blast') {
      st.blast += 1;
      this.fx.spawnText(pos, '范围 +1', '#ffa06a', 0.9);
    } else if (type === 'speed') {
      st.speed = Math.min(11.5, st.speed * 1.08);
      this.fx.spawnText(pos, '速度 +8%', '#7dffd4', 0.9);
    } else if (type === 'relic') {
      this.fx.spawnText(pos, '遗物降临', '#d8b8ff', 1.1);
      this.audio.play('upgrade');
      this.openRelicUpgrade();
      return;
    }
    this.fx.pickupBurst(pos, 0xffffff);
    this.ui.updateHud();
  }

  // ═════════════════════════════ flow ═════════════════════════════
  openPortal() {
    if (!this.level || this.level.portalActive) return;
    this.level.setPortalActive(true);
    this.ui.setWave(0, 0);
    this.fx.portalBurst(this.level.portalW, this.theme.accent2);
    this.audio.play('portal');
    this.shakeIfNear(this.level.portalW, 0.35);
    this.ui.toast('所有敌人已肃清 · 传送门开启', 'cyan', 3200);
    this.portalReadyAt = this.runTime + 0.7;
  }

  shakeIfNear(pos, amount) {
    if (!this.player) return;
    const d = this.player.pos.distanceTo(pos);
    const k = Math.max(0, 1 - d / 30);
    this.fx.shake(amount * k);
    if (k > 0.12 && amount >= 0.1) this.rumble(Math.min(0.9, amount * k * 1.5), Math.round(70 + amount * 150));
  }

  rumble(strength = 0.35, ms = 100) {
    if (this.gamepad) this.gamepad.rumble(strength, ms);
  }

  completeFloor() {
    if (this.state !== 'playing') return;
    this.state = 'upgrade';
    this.upgradeMode = 'floor';
    this.clearClickPath();
    this.audio.play('levelClear');
    this.fx.shake(0.2);
    this.openUpgradeScreen('floor');
  }

  openRelicUpgrade() {
    if (this.state !== 'playing') return;
    this.state = 'upgrade';
    this.upgradeMode = 'relic';
    this.rerollCount = 0;
    this.openUpgradeScreen('relic');
  }

  openUpgradeScreen(mode) {
    const rng = new RNG(this.seed).fork(`upgrade-${this.floor}-${mode}-${this.rerollCount}`);
    const offer = rollUpgrades(rng, this.ownedUpgrades, 3, this.floor);
    this.currentOffer = offer;
    const cost = Math.max(5, 15 + this.floor * 4 + this.rerollCount * 10 - this.player.stats.rerollDiscount);
    this.ui.showUpgrade(offer, {
      floor: this.floor,
      mode,
      gold: this.gold,
      rerollCost: cost,
      onPick: (upg) => this.chooseUpgrade(upg),
      onReroll: () => this.rerollUpgrade()
    });
    if (this.ui.upSub) {
      this.ui.upSub.innerHTML = mode === 'floor'
        ? `第 ${this.floor} 层已肃清 · 传送门正在等待`
        : '远古遗物 · 选择一项强化';
    }
    this.ui.setRerollState(this.gold, cost);
  }

  rerollUpgrade() {
    if (this.state !== 'upgrade') return;
    const cost = Math.max(5, 15 + this.floor * 4 + this.rerollCount * 10 - this.player.stats.rerollDiscount);
    if (this.gold < cost) {
      this.audio.play('beep', { pitch: 180 });
      return;
    }
    this.gold -= cost;
    this.rerollCount++;
    this.audio.play('select');
    this.fx.shake(0.05);
    this.openUpgradeScreen(this.upgradeMode);
    this.ui.updateHud();
  }

  chooseUpgrade(upg) {
    if (this.state !== 'upgrade') return;
    applyUpgrade(this, upg);
    this.audio.play('upgrade');
    this.fx.shake(0.15);
    this.ui.toast(`获得强化 · ${upg.name}`, 'cyan', 2600);
    if (upg.id === 'slow') {
      for (const e of this.enemies) if (!e.dead) e.speed *= 0.88;
    }
    const mode = this.upgradeMode;
    this.ui.hideUpgrade();
    this.state = 'playing';
    if (mode === 'floor') {
      this.advanceFloor();
    } else {
      this.player.invuln = Math.max(this.player.invuln, 1.0);
      this.ui.updateHud();
    }
  }

  advanceFloor() {
    this.state = 'transition';
    this.ui.fade(true);
    const token = ++this.floorToken;
    const nextFloor = this.floor + 1;
    setTimeout(() => {
      if (token !== this.floorToken) return;
      if (this.state === 'title' || this.state === 'gameover') return;
      try {
        this.startFloor(nextFloor);
      } catch (err) {
        console.error('floor transition failed', err);
        // A single retry with a clean world handles any leftover half-disposed state.
        try {
          this.startFloor(nextFloor);
        } catch (err2) {
          console.error('floor transition retry failed', err2);
          this.ui.fade(false);
          this.ui.toast('楼层加载失败，已返回标题', 'red', 4200);
          this.toTitle();
          return;
        }
      }
      if (token === this.floorToken) setTimeout(() => this.ui.fade(false), 180);
    }, 460);
  }

  onPlayerDeath() {
    if (this.state !== 'playing') return;
    this.state = 'dying';
    this.clearClickPath();
    this.deathT = 1.6;
    this.fx.shake(0.9);
    this.rumble(1, 380);
    this.fx.explosionCell(this.player.pos, 0xff4d5a, true);
    this.audio.play('hurt');
    this.audio.play('gameover');
    this.audio.stopMusic();
    this.ui.hideBoss();
    this.ui.flashDamage(1);
    setTimeout(() => this.ui.flashDamage(0), 250);
  }

  endRun() {
    this.state = 'gameover';
    this.ui.showGameOver({
      floor: this.floor,
      kills: this.kills,
      gold: this.gold,
      time: this.runTime
    });
    this.ui.showHud(false);
  }

  togglePause(force) {
    if (force !== undefined) {
      if (force && this.state === 'playing') {
        this.state = 'paused';
        this.ui.showPause(true);
      } else if (!force && this.state === 'paused') {
        this.state = 'playing';
        this.ui.showPause(false);
      }
      return;
    }
    if (this.state === 'playing') {
      this.state = 'paused';
      this.ui.showPause(true);
    } else if (this.state === 'paused') {
      this.state = 'playing';
      this.ui.showPause(false);
    }
  }

  onPlayerEnterCell(cell) {
    if (this.state !== 'playing') return;
    if (this.clickPath.length) {
      const next = this.clickPath[0];
      if (next.x === cell.x && next.z === cell.z) {
        this.clickPath.shift();
        if (!this.clickPath.length) this.clearClickPath();
      }
    }
    if (this.pickups) this.pickups.collectAt(cell);
    if (this.level && this.level.portalActive &&
        cell.x === this.level.portalCell.x && cell.z === this.level.portalCell.z &&
        this.runTime >= this.portalReadyAt) {
      this.completeFloor();
    }
  }

  // ═════════════════════════════ update ═════════════════════════════
  update(dt, time) {
    this.gamepad.update(dt);
    this.fx.update(dt, time);
    this.vignette.uniforms.uTime.value = time;
    this.updateClickMarker(dt, time);

    if (this.state === 'title') {
      if (this.level) {
        this.level.update(dt, time);
        this.showcaseAngle += dt * 0.055;
        const r = Math.max(this.level.cols, this.level.rows) * CELL * 0.62 + 8;
        this.camera.position.set(Math.cos(this.showcaseAngle) * r, r * 0.82, Math.sin(this.showcaseAngle) * r);
        this.camera.lookAt(0, 1.2, 0);
      }
      this.updateMinimapGuard(time);
      return;
    }

    if (this.state === 'paused' || this.state === 'gameover') {
      return;
    }

    if (this.state === 'upgrade' || this.state === 'transition') {
      if (this.level) this.level.update(dt, time);
      return;
    }

    if (this.state === 'dying') {
      this.deathT -= dt;
      this.player.update(dt, time);
      this.updateCamera(dt, time);
      if (this.level) this.level.update(dt, time);
      if (this.deathT <= 0) this.endRun();
      return;
    }

    // ── playing ──
    this.runTime += dt;
    this.floorTime += dt;
    this.floorPopT = Math.max(0, (this.floorPopT || 0) - dt);

    if (this.level) this.level.update(dt, time);
    this.player.update(dt, time);
    this.bombs.update(dt, time);

    // navigation field (refresh periodically)
    this.navTimer -= dt;
    if (this.navTimer <= 0 || this.navDirty) {
      this.navTimer = 0.25;
      this.navDirty = false;
      if (this.level && this.player) this.navDist = this.level.bfsFrom(this.player.cell.x, this.player.cell.z);
    }

    for (const e of [...this.enemies]) {
      e.update(dt, time);
    }
    for (const p of [...this.projectiles]) {
      p.update(dt);
    }
    if (this.pickups) this.pickups.update(dt, time);

    // contact damage
    this.checkContacts(dt);

    // hazards + fire tiles
    this.hazardTimer -= dt;
    if (this.hazardTimer <= 0) {
      this.hazardTimer = 0.8;
      if (this.level.isHazard(this.player.cell.x, this.player.cell.z) && !this.player.dead) {
        this.player.damage(1);
        this.fx.spawnText(this.player.pos.clone().setY(1.4), '岩浆!', '#ff9a5a', 0.9);
      }
    }
    this.fireTimer -= dt;
    if (this.fireTimer <= 0) {
      this.fireTimer = 0.5;
      if (this.bombs && this.bombs.fires.length) {
        for (const f of this.bombs.fires) {
          if (this.player.cell.x === f.cell.x && this.player.cell.z === f.cell.z && !this.player.dead) {
            this.player.damage(1);
          }
          for (const e of this.enemies) {
            if (!e.dead && e.cell.x === f.cell.x && e.cell.z === f.cell.z) e.hit(1, 'fire');
          }
        }
      }
    }

    // floor clear / wave pacing
    if (this.wavePending > 0) {
      this.wavePending -= dt;
      if (this.wavePending <= 0) this.spawnNextWave(false);
    }
    this.checkTimer -= dt;
    if (this.checkTimer <= 0) {
      this.checkTimer = 0.3;
      const anyAlive = this.aliveEnemies() > 0;
      const wavesLeft = !!this.enemyWaves && this.waveIndex < this.enemyWaves.length - 1;
      if (!anyAlive && wavesLeft && this.wavePending <= 0) {
        this.wavePending = 1.1;
        this.ui.toast('下一波敌人正在逼近…', 'red', 1400);
        this.audio.play('charge');
      }
      const cleared = this.isBossFloor ? (this.boss && this.boss.dead) : (!anyAlive && !wavesLeft);
      if (cleared && this.level && !this.level.portalActive) this.openPortal();
      // safe portal entry (in case portal opens underfoot)
      if (this.level && this.level.portalActive && this.runTime >= this.portalReadyAt &&
          this.player.cell.x === this.level.portalCell.x && this.player.cell.z === this.level.portalCell.z) {
        this.completeFloor();
      }
    }

    this.ui.updateEnemies(this.remainingEnemies());
    this.ui.updateTimer(this.runTime);
    this.ui.updateHud();
    this.updateMinimapGuard(time);
    this.updateCamera(dt, time);
  }

  checkContacts(dt) {
    if (!this.player || this.player.dead) return;
    for (const e of this.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      const dx = e.pos.x - this.player.pos.x;
      const dz = e.pos.z - this.player.pos.z;
      const range = e.isBoss ? 1.95 : e.radius * 0.66 + 0.42;
      if (dx * dx + dz * dz < range * range) {
        this.player.damage(e.contactDamage);
        if (this.player.dead) return;
      }
    }
  }

  updateMinimapGuard(time) {
    if (this.ui && this.level && this.player) this.ui.drawMinimap(time);
  }

  topCameraHeight() {
    if (!this.level) return CAM_TOP_Y;
    // Show most of the floor from above while keeping the characters legible.
    const rows = Math.min(30, this.level.rows);
    const y = (rows * CELL * 0.5) / Math.tan((this.camera.fov * Math.PI) / 360);
    return Math.max(CAM_TOP_Y, Math.min(82, y));
  }

  updateCamera(dt, time) {
    if (!this.player) return;
    const targetT = this.viewMode === 'top' ? 1 : 0;
    this.viewT += (targetT - this.viewT) * (1 - Math.exp(-dt * 7));
    const ease = this.viewT * this.viewT * (3 - 2 * this.viewT);

    // Fog recedes with the top-down camera, otherwise a high overview turns into soup.
    if (this.scene.fog && this.scene.fog.isFog) {
      const topH = this.topCameraHeight();
      const nearTop = Math.max(52, topH + 3);
      this.scene.fog.near = 58 + (nearTop - 58) * ease;
      this.scene.fog.far = 150 + (nearTop + 108 - 150) * ease;
    }

    // recenter the dragged viewport while the player moves
    if (!this.dragging && (this.player.moving || this.clickPath.length)) {
      const k = 1 - Math.exp(-dt * 2.6);
      this.camPan.x *= 1 - k;
      this.camPan.z *= 1 - k;
    }
    if (this.level) {
      const limX = Math.max(4, this.level.cols * CELL * 0.45);
      const limZ = Math.max(4, this.level.rows * CELL * 0.45);
      this.camPan.x = Math.max(-limX, Math.min(limX, this.camPan.x));
      this.camPan.z = Math.max(-limZ, Math.min(limZ, this.camPan.z));
    }

    const look = this.player.pos.clone();
    look.y = 0.6 * (1 - ease) + 0.25 * ease;
    look.x += this.camPan.x;
    look.z += this.camPan.z - 2.2 * (1 - ease);
    const f = this.player.facing;
    look.x += f.x * 0.9 * (1 - ease);
    look.z += f.z * 0.9 * (1 - ease);
    this.camLook.lerp(look, 1 - Math.exp(-dt * 5.2));

    const shake = this.fx.getShakeOffset(time);
    const isoX = this.camLook.x + shake.x;
    const isoY = CAM_ISO_Y + shake.y;
    const isoZ = this.camLook.z + CAM_ISO_BACK + shake.z;
    const topY = this.topCameraHeight() + shake.y;
    const px = isoX;
    const py = isoY + (topY - isoY) * ease;
    const pz = isoZ + (0.02 - CAM_ISO_BACK) * ease + shake.z * 0.2;
    this.camera.position.lerp(
      new THREE.Vector3(px, py, pz),
      1 - Math.exp(-dt * (6.5 + ease * 6))
    );
    this.camera.up.set(0, 1 - ease, -ease).normalize();
    this.camera.lookAt(
      this.camLook.x + shake.x * 0.6,
      this.camLook.y + shake.y * 0.5,
      this.camLook.z + shake.z * 0.6
    );
  }

  updateClickMarker(dt, time) {
    if (!this.clickMarker || !this.clickMarker.visible) return;
    this.clickMarkerTimer -= dt;
    if (this.clickMarkerTimer <= 0) {
      this.clickMarker.visible = false;
      return;
    }
    const pulse = 0.9 + Math.sin(time * 6) * 0.12;
    this.clickMarker.scale.setScalar(pulse);
    this.clickMarkerRing.material.opacity = 0.55 + Math.sin(time * 5) * 0.2;
  }

  animate() {
    requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const time = this.clock.elapsedTime;
    this.update(dt, time);
    if (!this.noRender) this.composer.render();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxPixelRatio));
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
    this.vignette.uniforms.uRes.value.set(w, h);
  }

  // debug
  debugKillAll() {
    for (const e of [...this.enemies]) {
      if (!e.dead && !e.isBoss) e.hit(999, 'debug');
    }
    if (this.boss && !this.boss.dead) this.boss.hit(9999, 'debug');
  }
}

const game = new Game();
// Exposed for automated QA and the desktop wrapper's diagnostics.
window.__blastbound = game;
