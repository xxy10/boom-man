// Gamepad support: standard mapping (Xbox / DualShock / DualSense) plus a
// tolerant fallback for controllers that only expose axes + buttons.
const DEADZONE = 0.38;

export class GamepadManager {
  constructor(game) {
    this.game = game;
    this.connected = false;
    this.name = '';
    this.prev = [];
    this.navDir = 0;
    this.navRepeat = 0;
    this.rumbleCooldown = 0;
    this.padDir = { x: 0, z: 0 };

    window.addEventListener('gamepadconnected', (e) => {
      // Some browsers only expose pads after the first button press; the poll
      // below handles both paths.
      this.onConnected(e.gamepad);
    });
    window.addEventListener('gamepaddisconnected', () => {
      this.connected = false;
      this.name = '';
      this.padDir.x = 0;
      this.padDir.z = 0;
      if (this.game.input) this.game.input.padDir = { x: 0, z: 0 };
      this.prev.length = 0;
      this.game.ui?.toast('🎮 手柄已断开', 'gold', 1800);
    });
  }

  getPad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (const pad of pads) if (pad && pad.connected) return pad;
    return null;
  }

  button(pad, i) {
    const b = pad.buttons && pad.buttons[i];
    return !!(b && (b.pressed || (b.value ?? 0) > 0.5));
  }

  onConnected(pad) {
    if (this.connected) return;
    this.connected = true;
    this.name = (pad && pad.id) || 'Gamepad';
    this.game.ui?.toast('🎮 手柄已连接 · 左摇杆移动 / A 炸弹 / B 引爆 / Y 视角', 'cyan', 4200);
  }

  update(dt) {
    this.rumbleCooldown = Math.max(0, this.rumbleCooldown - dt);
    const pad = this.getPad();
    if (!pad) {
      if (this.connected) {
        this.connected = false;
        this.name = '';
        this.game.input.padDir = { x: 0, z: 0 };
        this.prev.length = 0;
      }
      this.game.input.padDir = { x: 0, z: 0 };
      this.padDir.x = 0;
      this.padDir.z = 0;
      return;
    }
    if (!this.connected) this.onConnected(pad);

    const axes = pad.axes || [];
    const ax = axes[0] ?? 0;
    const ay = axes[1] ?? 0;
    let dx = 0;
    let dz = 0;
    if (this.button(pad, 14) || ax < -DEADZONE) dx = -1;
    else if (this.button(pad, 15) || ax > DEADZONE) dx = 1;
    if (this.button(pad, 12) || ay < -DEADZONE) dz = -1;
    else if (this.button(pad, 13) || ay > DEADZONE) dz = 1;
    if (dx !== 0 && dz !== 0) {
      if (Math.abs(ax) >= Math.abs(ay)) dz = 0;
      else dx = 0;
    }
    this.padDir.x = dx;
    this.padDir.z = dz;
    this.game.input.padDir = { x: dx, z: dz };
    if (dx !== 0 || dz !== 0) this.game.clearClickPath();

    const pressed = (i) => this.button(pad, i);
    const edge = (i) => pressed(i) && !this.prev[i];
    const st = this.game.state;

    if (st === 'playing') {
      if (edge(0) || edge(7)) this.game.placeBomb();
      if (edge(1) || edge(6)) this.game.remoteDetonate();
      if (edge(2)) { this.game.camPan.set(0, 0, 0); this.game.audio.play('select'); }
      if (edge(3)) this.game.toggleView();
      if (edge(9)) this.game.togglePause();
    } else if (st === 'paused') {
      if (edge(9) || edge(0)) this.game.togglePause(false);
    } else if (st === 'title') {
      if (edge(0) || edge(9)) this.game.startRun();
    } else if (st === 'gameover') {
      if (edge(0) || edge(9)) this.game.startRun();
      else if (edge(1) || edge(8)) this.game.toTitle();
    } else if (st === 'upgrade') {
      const ui = this.game.ui;
      let dir = 0;
      if (edge(14) || ax < -0.55) dir = -1;
      else if (edge(15) || ax > 0.55) dir = 1;
      const held = pressed(14) || ax < -0.55 ? -1 : pressed(15) || ax > 0.55 ? 1 : 0;
      if (dir !== 0) {
        this.navDir = dir;
        this.navRepeat = 0.32;
        ui.selectUpgrade((ui.upgradeSelected || 0) + dir);
        this.game.audio.play('select');
      } else if (held !== 0 && this.navDir === held) {
        this.navRepeat -= dt;
        if (this.navRepeat <= 0) {
          this.navRepeat = 0.16;
          ui.selectUpgrade((ui.upgradeSelected || 0) + held);
          this.game.audio.play('select');
        }
      } else if (held === 0) {
        this.navDir = 0;
      }
      if (edge(0) || edge(7)) ui.confirmUpgrade();
      if (edge(2)) ui.rerollUpgrade();
    }

    const count = pad.buttons ? pad.buttons.length : 0;
    for (let i = 0; i < count; i++) this.prev[i] = this.button(pad, i);
    for (let i = count; i < this.prev.length; i++) this.prev[i] = false;
  }

  rumble(strength = 0.4, ms = 120) {
    if (this.rumbleCooldown > 0) return;
    const pad = this.getPad();
    const act = pad && pad.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return;
    this.rumbleCooldown = 0.06;
    try {
      const p = act.playEffect('dual-rumble', {
        startDelay: 0,
        duration: Math.max(40, ms),
        weakMagnitude: Math.min(1, Math.max(0, strength * 0.65)),
        strongMagnitude: Math.min(1, Math.max(0, strength))
      });
      if (p && p.catch) p.catch(() => {});
    } catch (err) { /* controller may not support haptics */ }
  }
}
