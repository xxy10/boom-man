// DOM UI: HUD, minimap, toasts, upgrade cards, boss bar, screens.
import { RARITY_LABEL } from './upgrades.js';

const $ = (id) => document.getElementById(id);

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class UI {
  constructor(game) {
    this.game = game;
    this.el = {
      hud: $('hud'),
      hearts: $('hud-hearts'),
      bombs: $('hud-bombs'),
      blast: $('hud-blast'),
      speed: $('hud-speed'),
      kills: $('hud-kills'),
      gold: $('hud-gold'),
      enemies: $('hud-enemies'),
      wave: $('hud-wave'),
      floorLabel: $('hud-floor-label'),
      biome: $('hud-biome'),
      timer: $('hud-timer'),
      shieldRow: $('hud-shield-row'),
      minimap: $('minimap'),
      mmPct: $('mm-pct'),
      toasts: $('toasts'),
      bossbar: $('bossbar'),
      bossName: $('boss-name'),
      bossHp: $('boss-hp-txt'),
      bossFill: $('boss-fill'),
      title: $('title-screen'),
      titleSeed: $('title-seed'),
      upgrade: $('upgrade-screen'),
      upgradeCards: $('upgrade-cards'),
      upFloor: $('up-floor'),
      upKicker: $('up-kicker'),
      upSub: $('up-sub'),
      upGold: $('up-gold'),
      reroll: $('btn-reroll'),
      rerollCost: $('reroll-cost'),
      gameover: $('gameover-screen'),
      goFloor: $('go-floor'),
      goKills: $('go-kills'),
      goGold: $('go-gold'),
      goTime: $('go-time'),
      goSeed: $('go-seed'),
      pause: $('pause-screen'),
      pauseMute: $('btn-pause-mute'),
      damage: $('damage-vignette'),
      lowhp: $('lowhp'),
      flash: $('white-flash'),
      fade: $('fade'),
      banner: $('floor-banner'),
      fbK: $('fb-k'),
      fbT: $('fb-t'),
      fbS: $('fb-s'),
      mute: $('btn-mute'),
      pauseBtn: $('btn-pause'),
      loading: $('loading')
    };
    this.mmCtx = this.el.minimap.getContext('2d');
    this.lastMmDraw = 0;
    this.lastHudKey = '';
    this.damageTimer = null;
    this.bannerTimer = null;
    this.toastTimers = [];
    this.upgradeState = null;
    this.upgradeSelected = 0;
    this.bind();
  }

  bind() {
    const g = this.game;
    $('btn-start').addEventListener('click', () => g.startRun());
    $('btn-howto').addEventListener('click', () => this.showHowTo());
    $('btn-retry').addEventListener('click', () => g.startRun());
    $('btn-title').addEventListener('click', () => g.toTitle());
    $('btn-resume').addEventListener('click', () => g.togglePause(false));
    $('btn-pause-restart').addEventListener('click', () => { g.togglePause(false); g.startRun(); });
    $('btn-pause-mute').addEventListener('click', () => {
      const muted = g.audio.toggleMute();
      this.refreshMute(muted);
    });
    this.el.mute.addEventListener('click', () => {
      const muted = g.audio.toggleMute();
      this.refreshMute(muted);
    });
    this.el.pauseBtn.addEventListener('click', () => g.togglePause());
    const viewBtn = $('btn-view');
    if (viewBtn) viewBtn.addEventListener('click', () => g.toggleView());
    this.el.reroll.addEventListener('click', () => {
      if (this.upgradeState && this.upgradeState.onReroll) this.upgradeState.onReroll();
    });
  }

  refreshMute(muted) {
    this.el.mute.textContent = muted ? '🔇' : '🔊';
    this.el.pauseMute.textContent = `音 效：${muted ? '关' : '开'}`;
  }

  showLoading(show) {
    if (!this.el.loading) return;
    if (show) {
      this.el.loading.classList.remove('gone');
      this.el.loading.style.display = 'flex';
    } else {
      this.el.loading.classList.add('gone');
      setTimeout(() => { this.el.loading.style.display = 'none'; }, 600);
    }
  }

  showHud(show) {
    this.el.hud.classList.toggle('hidden', !show);
  }

  setSeed(seedLabel) {
    this.el.titleSeed.textContent = seedLabel;
    this.el.goSeed.textContent = seedLabel;
    this.el.mmPct.textContent = `SEED ${seedLabel}`;
  }

  // ── HUD ──────────────────────────────────────────────────────────────────
  updateHud() {
    const p = this.game.player;
    if (!p) return;
    const st = p.stats;
    const key = `${st.hp}|${st.maxHp}|${st.bombs}|${st.blast}|${st.speed.toFixed(2)}|${st.shield}|${st.shieldMax}|${this.game.gold}|${this.game.kills}`;
    if (key === this.lastHudKey) return;
    this.lastHudKey = key;

    let hearts = '';
    for (let i = 0; i < st.maxHp; i++) {
      const cls = i < st.hp ? 'heart' : 'heart empty';
      const pulse = st.hp <= 1 && i === 0 && st.hp > 0 ? ' pulse' : '';
      hearts += `<span class="${cls}${pulse}">♥</span>`;
    }
    this.el.hearts.innerHTML = hearts;

    if (st.shieldMax > 0) {
      this.el.shieldRow.classList.remove('hidden');
      let orbs = '';
      for (let i = 0; i < st.shieldMax; i++) {
        orbs += `<span class="shield-orb ${i < st.shield ? '' : 'off'}"></span>`;
      }
      this.el.shieldRow.innerHTML = `<span>护盾</span>${orbs}`;
    } else {
      this.el.shieldRow.classList.add('hidden');
    }

    this.el.bombs.textContent = st.bombs;
    this.el.blast.textContent = st.blast;
    this.el.speed.textContent = (st.speed / 6.4).toFixed(1) + 'x';
    this.el.kills.textContent = this.game.kills;
    this.el.gold.textContent = this.game.gold;
    this.el.lowhp.classList.toggle('on', st.hp <= 1 && !p.dead);

    this.el.upGold.textContent = this.game.gold;
  }

  setFloor(floor, theme, enemies) {
    this.el.floorLabel.textContent = `FLOOR ${String(floor).padStart(2, '0')}`;
    this.el.biome.textContent = theme.name;
    this.el.enemies.textContent = enemies;
    this.el.upFloor.textContent = floor;
    this._lastEnemies = enemies;
    this._lastTimer = '';
  }

  updateEnemies(n) {
    if (this._lastEnemies === n) return;
    this._lastEnemies = n;
    this.el.enemies.textContent = n;
  }

  setWave(current, total) {
    if (!this.el.wave) return;
    if (!total || total <= 1) {
      this.el.wave.classList.add('hidden');
      this.el.wave.textContent = '';
      return;
    }
    this.el.wave.classList.remove('hidden');
    this.el.wave.textContent = `· 波 ${current}/${total}`;
  }

  updateTimer(sec) {
    const s = fmtTime(sec);
    if (this._lastTimer === s) return;
    this._lastTimer = s;
    this.el.timer.textContent = s;
  }

  toast(text, kind = '', duration = 2600) {
    const div = document.createElement('div');
    div.className = `toast ${kind}`;
    div.innerHTML = text;
    this.el.toasts.appendChild(div);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
    const t = setTimeout(() => {
      div.classList.add('out');
      setTimeout(() => div.remove(), 400);
    }, duration);
    this.toastTimers.push(t);
  }

  flashDamage(intensity = 1) {
    const d = this.el.damage;
    d.style.transition = 'opacity .04s';
    d.style.opacity = String(intensity);
    d.classList.remove('show');
    clearTimeout(this.damageTimer);
    this.damageTimer = setTimeout(() => {
      d.style.transition = 'opacity .45s';
      d.style.opacity = '0';
    }, 90);
  }

  showBoss(boss) {
    this.el.bossbar.classList.remove('hidden');
    this.el.bossName.textContent = boss.name;
    this.updateBossBar(boss);
  }

  updateBossBar(boss) {
    const pct = Math.max(0, boss.hp / boss.maxHp);
    this.el.bossFill.style.width = `${pct * 100}%`;
    this.el.bossHp.textContent = `${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`;
  }

  hideBoss() {
    this.el.bossbar.classList.add('hidden');
  }

  setMods(mods) {
    const chip = $('mods-chip');
    const text = $('hud-mods');
    if (!chip || !text) return;
    if (!mods || !mods.length) {
      chip.classList.add('hidden');
      text.textContent = '';
      chip.style.borderColor = '';
      return;
    }
    chip.classList.remove('hidden');
    text.innerHTML = mods.map((m) => `${m.icon} ${m.name}`).join(' · ');
    chip.style.borderColor = mods[0].color + '66';
  }

  floorBanner(floor, theme) {
    this.el.fbK.textContent = `FLOOR ${String(floor).padStart(2, '0')}`;
    this.el.fbT.textContent = theme.name;
    this.el.fbS.textContent = theme.en;
    const b = this.el.banner;
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
  }

  fade(on) {
    this.el.fade.classList.toggle('on', on);
  }

  // ── screens ─────────────────────────────────────────────────────────────
  showTitle(show) {
    this.el.title.classList.toggle('hidden', !show);
  }

  showUpgrade(offer, opts) {
    this.upgradeState = { ...opts, offer };
    this.upgradeSelected = 0;
    this.el.upFloor.textContent = opts.floor;
    this.el.upKicker.textContent = opts.mode === 'relic' ? 'RELIC FOUND' : 'LEVEL CLEARED';
    this.el.upSub.innerHTML = opts.mode === 'relic'
      ? '远古遗物 · 选择一项强化'
      : `第 ${opts.floor} 层已肃清 · 传送门正在等待`;
    this.renderUpgradeCards(offer, opts);
    this.el.upgrade.classList.remove('hidden');
  }

  renderUpgradeCards(offer, opts) {
    const container = this.el.upgradeCards;
    container.innerHTML = '';
    offer.forEach((upg, i) => {
      const owned = this.game.ownedUpgrades[upg.id] || 0;
      const card = document.createElement('div');
      card.className = `card rar-${upg.rarity}`;
      card.innerHTML = `
        <span class="hkey">${i + 1}</span>
        <div class="rar">${RARITY_LABEL[upg.rarity].toUpperCase()} · ${upg.rarity.toUpperCase()}</div>
        <div class="icon">${upg.icon}</div>
        <div class="cname">${upg.name}</div>
        <div class="cdesc">${upg.desc()}</div>
        <div class="cstack">${owned > 0 ? `已拥有 ×${owned}` : ''}</div>
      `;
      card.addEventListener('click', () => {
        if (!this.upgradeState) return;
        const fn = this.upgradeState.onPick;
        if (fn) fn(upg);
      });
      card.addEventListener('mouseenter', () => this.selectUpgrade(i));
      container.appendChild(card);
    });
    this.el.upGold.textContent = this.game.gold;
    this.el.rerollCost.textContent = opts.rerollCost;
    this.el.reroll.disabled = this.game.gold < opts.rerollCost;
    this.updateUpgradeSelection();
  }

  selectUpgrade(i) {
    if (!this.upgradeState || !this.upgradeState.offer) return;
    const n = this.upgradeState.offer.length;
    if (!n) return;
    this.upgradeSelected = ((i % n) + n) % n;
    this.updateUpgradeSelection();
  }

  updateUpgradeSelection() {
    const cards = this.el.upgradeCards.children;
    for (let i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('selected', i === this.upgradeSelected);
    }
  }

  confirmUpgrade() {
    const st = this.upgradeState;
    if (!st || !st.offer) return;
    const upg = st.offer[this.upgradeSelected] || st.offer[0];
    if (upg && st.onPick) st.onPick(upg);
  }

  rerollUpgrade() {
    const st = this.upgradeState;
    if (!st || !st.onReroll) return;
    if (this.game.gold < st.rerollCost) return;
    st.onReroll();
  }

  hideUpgrade() {
    this.upgradeState = null;
    this.el.upgrade.classList.add('hidden');
  }

  setRerollState(gold, cost) {
    this.el.upGold.textContent = gold;
    this.el.rerollCost.textContent = cost;
    this.el.reroll.disabled = gold < cost;
  }

  showGameOver(stats) {
    this.el.goFloor.textContent = stats.floor;
    this.el.goKills.textContent = stats.kills;
    this.el.goGold.textContent = stats.gold;
    this.el.goTime.textContent = fmtTime(stats.time);
    this.el.gameover.classList.remove('hidden');
    this.el.lowhp.classList.remove('on');
  }

  hideGameOver() {
    this.el.gameover.classList.add('hidden');
  }

  showPause(show) {
    this.el.pause.classList.toggle('hidden', !show);
  }

  showHowTo() {
    if (this.howto) { this.howto.classList.remove('hidden'); return; }
    const overlay = document.createElement('div');
    overlay.className = 'screen dark';
    overlay.style.zIndex = '40';
    overlay.innerHTML = `
      <div class="panel" style="max-width:640px;padding:38px 42px;pointer-events:auto;background:linear-gradient(165deg,rgba(16,24,38,.98),rgba(6,10,17,.98));">
        <div class="up-kicker" style="text-align:left;">HOW TO PLAY</div>
        <div style="font-size:26px;font-weight:900;letter-spacing:.08em;margin-bottom:8px;">生存指南</div>
        <div style="font-size:12px;line-height:2.1;color:#9fb4cc;letter-spacing:.04em;">
          <b style="color:#eaf4ff;">目标</b>：清除每层所有敌人，踏入激活的传送门，选择强化，深入下一层。每 5 层会遭遇首领。<br>
          <b style="color:#eaf4ff;">移动</b>：WASD / 方向键（一次一格）。<b style="color:#eaf4ff;">炸弹</b>：SPACE，火焰会沿十字方向蔓延并被墙体阻隔。<br>
          <b style="color:#eaf4ff;">连锁</b>：爆炸会引燃其他炸弹，利用这一点制造连锁爆破。<br>
          <b style="color:#eaf4ff;">财富</b>：破坏金色宝箱与敌人会掉落金币，金币可在升级界面重抽选项。<br>
          <b style="color:#eaf4ff;">危险</b>：自己的爆炸同样会伤害你；岩浆地面会造成持续伤害。<br>
          <b style="color:#eaf4ff;">遥控</b>：获得遥控引信后，炸弹不会自爆，按 E 同时引爆。<br>
          <b style="color:#eaf4ff;">成长</b>：每次升级三选一，稀有度与楼层会影响出现概率，优先围绕当前风格构建。
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:26px;">
          <button class="btn small" id="howto-close">明 白 了</button>
        </div>
      </div>
    `;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.id === 'howto-close') overlay.classList.add('hidden');
    });
    document.body.appendChild(overlay);
    this.howto = overlay;
  }

  // ── minimap ─────────────────────────────────────────────────────────────
  drawMinimap(time) {
    if (time - this.lastMmDraw < 0.1) return;
    this.lastMmDraw = time;
    const game = this.game;
    const level = game.level;
    if (!level) return;
    const c = this.el.minimap;
    const ctx = this.mmCtx;
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(4,8,13,0.75)';
    ctx.fillRect(0, 0, W, H);
    const pad = 6;
    const cell = Math.max(2, Math.min((W - pad * 2) / level.cols, (H - pad * 2) / level.rows));
    const ox = (W - level.cols * cell) / 2;
    const oy = (H - level.rows * cell) / 2;
    const theme = game.theme;
    const VOID = 3;
    for (let z = 0; z < level.rows; z++) {
      for (let x = 0; x < level.cols; x++) {
        const t = level.cellAt(x, z);
        if (t === VOID) {
          if (level.pits.has(level.idx(x, z))) {
            ctx.fillStyle = 'rgba(8, 6, 18, 0.85)';
            ctx.fillRect(ox + x * cell, oy + z * cell, Math.ceil(cell), Math.ceil(cell));
          }
          continue;
        }
        let col;
        if (t === 1) col = 'rgba(90,112,132,0.30)';
        else if (t === 2) {
          if (level.chests.has(level.idx(x, z))) col = 'rgba(255,200,90,0.9)';
          else if (level.barrels.has(level.idx(x, z))) col = 'rgba(255,110,60,0.8)';
          else col = 'rgba(120,90,60,0.72)';
        } else col = 'rgba(30,48,60,0.42)';
        if (t === 0 && level.isHazard(x, z)) col = 'rgba(255,90,30,0.8)';
        ctx.fillStyle = col;
        ctx.fillRect(ox + x * cell, oy + z * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
    // portal
    const pc = level.portalCell;
    const portalOn = level.portalActive;
    ctx.save();
    ctx.shadowBlur = 10;
    ctx.shadowColor = portalOn ? '#5ee7ff' : '#415566';
    ctx.fillStyle = portalOn ? '#9ff2ff' : '#596d7d';
    ctx.beginPath();
    ctx.arc(ox + (pc.x + 0.5) * cell, oy + (pc.z + 0.5) * cell, Math.max(2.5, cell * 0.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // pickups
    ctx.fillStyle = '#ffcf5a';
    for (const p of game.pickups.list) {
      if (p.type === 'coin') continue;
      ctx.beginPath();
      ctx.arc(ox + (p.cell.x + 0.5) * cell, oy + (p.cell.z + 0.5) * cell, Math.max(1.4, cell * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }
    // bombs
    for (const b of game.bombs.list) {
      ctx.fillStyle = b.owner === 'enemy' ? '#ff5a3a' : '#ffb04a';
      ctx.beginPath();
      ctx.arc(ox + (b.cell.x + 0.5) * cell, oy + (b.cell.z + 0.5) * cell, Math.max(1.5, cell * 0.3), 0, Math.PI * 2);
      ctx.fill();
    }
    // enemies
    ctx.save();
    ctx.shadowBlur = 6;
    ctx.shadowColor = '#ff4050';
    for (const e of game.enemies) {
      if (e.dead) continue;
      ctx.fillStyle = e.isBoss ? '#ff3060' : e.elite ? '#ffcf6b' : '#ff5a6e';
      ctx.beginPath();
      const r = e.isBoss ? Math.max(4, cell * 1.1) : Math.max(1.6, cell * 0.34);
      ctx.arc(ox + (e.cell.x + 0.5) * cell, oy + (e.cell.z + 0.5) * cell, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // player
    const pl = game.player;
    if (pl) {
      const px = ox + (pl.pos.x / 2 + (level.cols - 1) / 2 + 0.5) * cell;
      const pz = oy + (pl.pos.z / 2 + (level.rows - 1) / 2 + 0.5) * cell;
      ctx.save();
      ctx.shadowBlur = 12;
      ctx.shadowColor = '#5ee7ff';
      ctx.fillStyle = '#d8faff';
      ctx.beginPath();
      ctx.arc(px, pz, Math.max(2.4, cell * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(94,231,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, pz, Math.max(4, cell * 0.9) + Math.sin(time * 4) * 1.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // viewport frame
    ctx.strokeStyle = 'rgba(94,231,255,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox - 1, oy - 1, level.cols * cell + 2, level.rows * cell + 2);
  }

  dispose() {}
}
