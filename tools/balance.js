/*
 * tools/balance.js — Node 批量平衡脚本。
 * 用法：
 *   node tools/balance.js                 # 默认 10,000 场
 *   node tools/balance.js --n=5000 --seed=20261229
 *   node tools/balance.js --matrix        # 额外跑 policy 对照
 *   node tools/balance.js --sensitivity   # 单卡敏感性（按卡组分别扰动；1,000 场/项粗筛 + 前 3 名 10,000 场复核）
 */
'use strict';

const DATA = require('../js/data.js');
require('../js/rng.js');
require('../js/engine.js');
require('../js/ai.js');
const Sim = require('../js/sim.js');

function arg(name, def) {
  const p = process.argv.find(a => a.startsWith('--' + name + '='));
  return p ? p.split('=')[1] : def;
}
const hasFlag = name => process.argv.includes('--' + name);

const N = parseInt(arg('n', '10000'), 10);
const SEED = parseInt(arg('seed', '20261229'), 10);
const pct = x => (x * 100).toFixed(2) + '%';

function printReport(res, title) {
  console.log('\n===== ' + title + ' =====');
  console.log('对局数: ' + res.n + '  基础种子: ' + res.baseSeed + '  policies: A=' + res.policies.A + ', B=' + res.policies.B);
  console.log('总胜率   A(快攻): ' + pct(res.winRateA) + '   B(控制/法术组合): ' + pct(res.winRateB) + '   平局: ' + pct(res.drawRate));
  console.log('先手胜率: ' + pct(res.firstPlayerWinRate));
  console.log('A 先手: ' + pct(res.aFirstWinRate) + ' (' + res.aFirstWins + '/' + res.aFirstGames + ')   A 后手: ' + pct(res.aSecondWinRate) + ' (' + res.aSecondWins + '/' + res.aSecondGames + ')');
  console.log('平均回合: ' + res.avgRounds.toFixed(2) + '  P10/P50/P90: ' + res.p10Rounds + ' / ' + res.p50Rounds + ' / ' + res.p90Rounds + '  最短/最长: ' + res.minRounds + ' / ' + res.maxRounds);
  const totalSpent = res.totals.energySpent.A + res.totals.energySpent.B;
  const totalAvail = res.totals.energyAvailable.A + res.totals.energyAvailable.B;
  console.log('能量利用率: 总体 ' + pct(totalAvail ? totalSpent / totalAvail : 0) + '  A ' + pct(res.energyUtilization.A) + '   B ' + pct(res.energyUtilization.B));
  console.log('总伤害(英雄/随从) A: ' + res.totals.heroDamageDealt.A + ' / ' + res.totals.minionDamageDealt.A + '   B: ' + res.totals.heroDamageDealt.B + ' / ' + res.totals.minionDamageDealt.B);
  console.log('平均每局: 抽牌 A ' + (res.totals.cardsDrawn.A / res.n).toFixed(2) + ' / B ' + (res.totals.cardsDrawn.B / res.n).toFixed(2) + '；出牌 A ' + (res.totals.cardsPlayed.A / res.n).toFixed(2) + ' / B ' + (res.totals.cardsPlayed.B / res.n).toFixed(2));
  console.log('平均每局: 英雄技能 A ' + (res.totals.heroPowerUses.A / res.n).toFixed(2) + ' / B ' + (res.totals.heroPowerUses.B / res.n).toFixed(2) + '；治疗 A ' + (res.totals.healingDone.A / res.n).toFixed(2) + ' / B ' + (res.totals.healingDone.B / res.n).toFixed(2));
  console.log('平均每局: 疲劳伤害 A ' + (res.totals.fatigueDamage.A / res.n).toFixed(2) + ' / B ' + (res.totals.fatigueDamage.B / res.n).toFixed(2));
  console.log('烈焰风暴: A ' + res.totals.flamestrikeCasts.A + ' 次 / B ' + res.totals.flamestrikeCasts.B + ' 次；B 平均命中 ' + (res.totals.flamestrikeCasts.B ? (res.totals.flamestrikeHits.B / res.totals.flamestrikeCasts.B).toFixed(2) : '0') + '，平均击杀 ' + (res.totals.flamestrikeCasts.B ? (res.totals.flamestrikeKills.B / res.totals.flamestrikeCasts.B).toFixed(2) : '0'));
  console.log('银行家战吼: A ' + res.totals.bankerCasts.A + ' 次 / B ' + res.totals.bankerCasts.B + ' 次；含银行家战吼对局 ' + res.gamesWithBanker + ' / ' + res.n + '；含疲劳伤害对局 ' + res.gamesWithFatigue + ' / ' + res.n);
  console.log('单回合最高抽牌: A ' + res.maxCardsDrawnInTurn.A + ' / B ' + res.maxCardsDrawnInTurn.B + '；单回合最高出牌: A ' + res.maxCardsPlayedInTurn.A + ' / B ' + res.maxCardsPlayedInTurn.B);

  ['A', 'B'].forEach(side => {
    const deck = DATA.DECKS[side];
    console.log('\n卡组 ' + side + '（' + deck.name + '）出场率（至少打出 1 张的局数 / ' + res.n + '）：');
    deck.cards.forEach(([defId]) => {
      const def = DATA.CARD_BY_ID[defId];
      const rate = (res.gamesWithDef[side][defId] || 0) / res.n;
      console.log('  ' + defId + ' ' + def.name + '  ' + pct(rate));
    });
  });
}

function perturbRun(task, n) {
  // 把该方卡组里的目标卡替换成同 id 的克隆（只影响这一方），再跑 n 场
  const cards = JSON.parse(JSON.stringify(DATA.CARDS));
  const deckA = JSON.parse(JSON.stringify(DATA.DECKS.A.cards));
  const deckB = JSON.parse(JSON.stringify(DATA.DECKS.B.cards));
  const src = DATA.CARD_BY_ID[task.defId];
  const clone = JSON.parse(JSON.stringify(src));
  const newId = task.defId + '_P';
  clone.id = newId;
  let label;
  if (clone.type === 'minion') {
    clone.attack = (clone.attack || 0) + 1;
    label = '攻击 +1';
  } else if (clone.spell && typeof clone.spell.value === 'number') {
    clone.spell.value += 1;
    label = clone.spell.kind === 'aoeEnemyMinions' ? 'AOE 伤害 +1' : (clone.spell.kind === 'heal' ? '治疗 +1' : (clone.spell.kind === 'draw' ? '抽牌 +1' : '伤害 +1'));
  } else {
    label = '效果 +1';
  }
  cards.push(clone);
  const deck = task.side === 'A' ? deckA : deckB;
  deck.forEach(pair => { if (pair[0] === task.defId) pair[0] = newId; });
  const res = Sim.runMonteCarlo(cards, deckA, deckB, n, SEED, { A: 'aggro', B: 'control' });
  return { res, label };
}

function runSensitivity(nScreen, nConfirm) {
  console.log('\n===== 单卡敏感性（按卡组分别扰动；仅改变该方该卡的克隆定义） =====');
  const base = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, nScreen, SEED, { A: 'aggro', B: 'control' });
  const tasks = [];
  ['A', 'B'].forEach(side => {
    const seen = {};
    DATA.DECKS[side].cards.forEach(([defId]) => {
      if (!seen[defId]) { seen[defId] = true; tasks.push({ side, defId }); }
    });
  });
  const results = tasks.map(task => {
    const out = perturbRun(task, nScreen);
    return { task, label: out.label, delta: out.res.winRateA - base.winRateA, winA: out.res.winRateA };
  });
  results.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  console.log('粗筛 n=' + nScreen + '，基线 A 胜率 ' + pct(base.winRateA) + '（1,000 场 95% CI 约 ±3.1pp，方向参考）');
  results.forEach((r, i) => {
    const def = DATA.CARD_BY_ID[r.task.defId];
    console.log('  ' + String(i + 1).padStart(2) + '. ' + r.task.side + ' ' + r.task.defId + ' ' + def.name + ' ' + r.label + '  ΔA=' + (r.delta >= 0 ? '+' : '') + (r.delta * 100).toFixed(2) + 'pp  (A ' + pct(r.winA) + ')');
  });
  console.log('\n----- 前 3 名复核 n=' + nConfirm + ' -----');
  const baseConfirm = nConfirm !== nScreen
    ? Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, nConfirm, SEED, { A: 'aggro', B: 'control' })
    : base;
  console.log('基线 A 胜率（n=' + nConfirm + '）: ' + pct(baseConfirm.winRateA));
  results.slice(0, 3).forEach(r => {
    const out = perturbRun(r.task, nConfirm);
    const def = DATA.CARD_BY_ID[r.task.defId];
    const d = out.res.winRateA - baseConfirm.winRateA;
    console.log('  ' + r.task.side + ' ' + def.name + ' ' + r.label + '  ΔA=' + (d >= 0 ? '+' : '') + (d * 100).toFixed(2) + 'pp（相对同规模基线，' + nConfirm + ' 场）');
  });
}

const res = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, N, SEED, { A: 'aggro', B: 'control' });
printReport(res, '默认：A=aggro vs B=control');

if (hasFlag('matrix')) {
  const combos = [
    ['aggro', 'control', 'A aggro vs B control'],
    ['aggro', 'aggro', 'A aggro vs B aggro（都按快攻打分）'],
    ['control', 'control', 'A control vs B control（都按控制打分）'],
    ['control', 'aggro', 'A control vs B aggro（策略对调）'],
    ['aggro', 'random', 'A aggro vs B random（控制方随机出牌）'],
    ['random', 'control', 'A random vs B control（快攻方随机出牌）'],
    ['random', 'random', 'A random vs B random（双方随机）'],
    ['lookahead', 'control', 'A lookahead vs B control（快攻方前瞻）', 1000],
    ['aggro', 'lookahead', 'A aggro vs B lookahead（控制方前瞻）', 1000],
    ['lookahead', 'lookahead', 'A lookahead vs B lookahead（双方前瞻）', 1000]
  ];
  combos.forEach(([pa, pb, title, cap]) => {
    const n = Math.min(N, cap || 5000);
    const r = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, n, SEED, { A: pa, B: pb });
    console.log('\n策略对照 [' + title + '] n=' + r.n + ': A 胜率 ' + pct(r.winRateA) + ' / B ' + pct(r.winRateB) + '，先手 ' + pct(r.firstPlayerWinRate) + '，平均回合 ' + r.avgRounds.toFixed(2));
  });
}

if (hasFlag('sensitivity')) {
  runSensitivity(parseInt(arg('sn', '1000'), 10), parseInt(arg('cn', '10000'), 10));
}
