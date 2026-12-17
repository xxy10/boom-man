// Random per-floor anomalies ("异常") that reshape each run.
export const MODIFIERS = [
  {
    id: 'swarm', name: '虫潮', icon: '🐛', color: '#72f0a8',
    desc: '敌人数量 +45%，但生命 -15%',
    toast: '虫潮：敌人更多，但更脆弱'
  },
  {
    id: 'frenzy', name: '狂暴', icon: '⚡', color: '#ffcf6b',
    desc: '所有敌人移动速度 +20%',
    toast: '狂暴：敌人移动更快'
  },
  {
    id: 'greed', name: '贪婪', icon: '🪙', color: '#ffd06b',
    desc: '所有金币价值 +2',
    toast: '贪婪：金币价值提升'
  },
  {
    id: 'bounty', name: '悬赏', icon: '🎯', color: '#ffe6a8',
    desc: '每个敌人额外掉落一枚金币',
    toast: '悬赏：每个敌人都会掉落金币'
  },
  {
    id: 'volatile', name: '易燃', icon: '🧨', color: '#ff7a6a',
    desc: '炸弹引信时间 -25%',
    toast: '易燃：炸弹引信更短，节奏更快'
  },
  {
    id: 'elite', name: '精英', icon: '💀', color: '#b28bff',
    desc: '精英敌人出现率大幅提升',
    toast: '精英：强大敌人现身'
  },
  {
    id: 'inferno', name: '熔狱', icon: '🌋', color: '#ff8a3c',
    desc: '楼层中会出现更多岩浆',
    toast: '熔狱：地面布满滚烫岩浆'
  }
];

export function pickModifiers(rng, floor) {
  if (floor <= 1) return [];
  const chances = floor % 5 === 0 ? [0.85, 0.35] : [0.6, 0.2];
  if (!rng.chance(chances[0])) return [];
  const pool = rng.shuffle(MODIFIERS);
  const picks = [pool[0]];
  if (pool.length > 1 && rng.chance(chances[1])) picks.push(pool[1]);
  return picks;
}

export function modifierById(id) {
  return MODIFIERS.find((m) => m.id === id) || null;
}
