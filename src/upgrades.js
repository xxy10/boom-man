// Roguelike upgrades: weighted offers, rarity, stacking rules.
import { RNG } from './rng.js';

export const RARITY_LABEL = { common: '普通', rare: '稀有', epic: '史诗' };
export const RARITY_WEIGHT = { common: 10, rare: 3.6, epic: 1.25 };

export const UPGRADES = [
  {
    id: 'bomb', name: '炸弹匠人', icon: '💣', rarity: 'common', maxStacks: 5,
    desc: () => '最大可同时放置的炸弹 +1。',
    apply: (p) => { p.stats.bombs += 1; }
  },
  {
    id: 'blast', name: '烈焰核心', icon: '🔥', rarity: 'common', maxStacks: 6,
    desc: () => '爆炸范围 +1 格。',
    apply: (p) => { p.stats.blast += 1; }
  },
  {
    id: 'speed', name: '疾风之靴', icon: '👟', rarity: 'common', maxStacks: 5,
    desc: () => '移动速度 +12%。',
    apply: (p) => { p.stats.speed = Math.min(11.5, p.stats.speed * 1.12); }
  },
  {
    id: 'vitality', name: '生命宝石', icon: '❤️', rarity: 'common', maxStacks: 5,
    desc: () => '最大生命 +1，并立即回复 1 点生命。',
    apply: (p) => { p.stats.maxHp += 1; p.stats.hp = Math.min(p.stats.maxHp, p.stats.hp + 1); }
  },
  {
    id: 'quickFuse', name: '速燃引信', icon: '⏱️', rarity: 'common', maxStacks: 2,
    desc: () => '炸弹引信时间 -22%（节奏更快）。',
    apply: (p) => { p.stats.fuse = Math.max(0.85, p.stats.fuse * 0.78); }
  },
  {
    id: 'lucky', name: '幸运硬币', icon: '🍀', rarity: 'common', maxStacks: 3,
    desc: () => '金币收益 +1，敌人掉落更丰厚。',
    apply: (p) => { p.stats.luck += 1; }
  },
  {
    id: 'regen', name: '余烬之心', icon: '💖', rarity: 'common', maxStacks: 3,
    desc: () => '进入新楼层时回复 1 点生命。',
    apply: (p) => { p.stats.regen += 1; }
  },
  {
    id: 'iframe', name: '闪避本能', icon: '🌀', rarity: 'common', maxStacks: 2,
    desc: () => '受击后的无敌时间 +0.35 秒。',
    apply: (p) => { p.stats.iframe += 0.35; }
  },
  {
    id: 'pierce', name: '穿透冲击', icon: '💥', rarity: 'rare', maxStacks: 1,
    desc: () => '爆炸会穿透软墙并继续蔓延，清场效率大增。',
    apply: (p) => { p.stats.pierce = true; }
  },
  {
    id: 'kick', name: '踢弹术', icon: '🦵', rarity: 'rare', maxStacks: 1,
    desc: () => '走向炸弹时将其踢出，关键时刻可以把危险送走。',
    apply: (p) => { p.stats.kick = true; }
  },
  {
    id: 'magnet', name: '磁力拾取', icon: '🧲', rarity: 'rare', maxStacks: 1,
    desc: () => '自动吸附 5 格范围内的掉落物。',
    apply: (p) => { p.stats.magnet = true; }
  },
  {
    id: 'shield', name: '能量护盾', icon: '🛡️', rarity: 'rare', maxStacks: 2,
    desc: () => '每层开始时获得 1 层护盾，可抵挡一次伤害。',
    apply: (p) => { p.stats.shieldMax += 1; p.stats.shield += 1; }
  },
  {
    id: 'damage', name: '高压装药', icon: '☄️', rarity: 'rare', maxStacks: 2,
    desc: () => '爆炸伤害 +1，炸弹可以一击清理强敌。',
    apply: (p) => { p.stats.damage += 1; }
  },
  {
    id: 'slow', name: '时间枷锁', icon: '🐌', rarity: 'rare', maxStacks: 3,
    desc: () => '所有敌人移动速度 -12%。',
    apply: (p) => { p.stats.slow += 0.12; }
  },
  {
    id: 'remote', name: '遥控引信', icon: '🧨', rarity: 'epic', maxStacks: 1,
    desc: () => '炸弹不再自动引爆，随时按 E 同时引爆所有炸弹。',
    apply: (p) => { p.stats.remote = true; }
  },
  {
    id: 'fireTrail', name: '燃烧大地', icon: '🌋', rarity: 'epic', maxStacks: 1,
    desc: () => '爆炸会在地面留下持续灼烧的火海。',
    apply: (p) => { p.stats.fireTrail = true; }
  },
  {
    id: 'glass', name: '背水一战', icon: '💀', rarity: 'epic', maxStacks: 1,
    desc: () => '最大生命 -1，但获得 +2 炸弹与 +1 爆炸范围。',
    apply: (p) => {
      p.stats.maxHp = Math.max(1, p.stats.maxHp - 1);
      p.stats.hp = Math.min(p.stats.hp, p.stats.maxHp);
      p.stats.bombs += 2;
      p.stats.blast += 1;
    }
  },
  {
    id: 'dice', name: '命运骰子', icon: '🎲', rarity: 'epic', maxStacks: 1,
    desc: () => '升级重抽费用永久降低 10 金币。',
    apply: (p) => { p.stats.rerollDiscount += 10; }
  }
];

export function upgradeCount(owned, id) {
  return owned[id] || 0;
}

export function availableUpgrades(owned) {
  return UPGRADES.filter((u) => upgradeCount(owned, u.id) < u.maxStacks);
}

export function rollUpgrades(rng, owned, count = 3, floor = 1) {
  const pool = availableUpgrades(owned);
  const picks = [];
  const used = new Set();
  const rareBoost = 1 + Math.max(0, floor - 1) * 0.09;

  const draw = (filter) => {
    const candidates = pool.filter((u) => !used.has(u.id) && (!filter || filter(u)));
    if (!candidates.length) return null;
    let total = 0;
    const weighted = candidates.map((u) => {
      let w = RARITY_WEIGHT[u.rarity];
      if (u.rarity !== 'common') w *= rareBoost;
      total += w;
      return { u, w };
    });
    let r = rng.next() * total;
    for (const it of weighted) {
      r -= it.w;
      if (r <= 0) return it.u;
    }
    return weighted[weighted.length - 1].u;
  };

  // guarantee at least one non-common when possible
  const first = draw((u) => u.rarity !== 'common') || draw();
  if (first) { picks.push(first); used.add(first.id); }
  while (picks.length < count) {
    const u = draw();
    if (!u) break;
    picks.push(u);
    used.add(u.id);
  }
  return picks;
}

export function applyUpgrade(game, upg) {
  upg.apply(game.player);
  game.ownedUpgrades[upg.id] = (game.ownedUpgrades[upg.id] || 0) + 1;
  game.ui.updateHud();
}

export function makeRunRng(seed) {
  return new RNG(seed);
}
