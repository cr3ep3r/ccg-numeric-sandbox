/*
 * tools/test.js — Node 单元测试（零依赖）。运行：node tools/test.js
 */
'use strict';

const DATA = require('../js/data.js');
const RNG = require('../js/rng.js');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const Sim = require('../js/sim.js');
const Analysis = require('../js/analysis.js');

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    failed++;
    failures.push({ name, error: e });
    console.log('  FAIL  ' + name + '  ->  ' + e.message);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}
function approx(a, b, eps, msg) {
  if (Math.abs(a - b) > (eps || 1e-9)) throw new Error((msg || 'approx') + ': ' + a + ' vs ' + b);
}

let uidSeq = 0;
function makeCard(id, owner) {
  const d = DATA.CARD_BY_ID[id];
  if (!d) throw new Error('unknown card ' + id);
  return {
    uid: (owner || 'A') + '-T' + (++uidSeq),
    defId: d.id, name: d.name, type: d.type, cost: d.cost,
    attack: d.attack || 0,
    health: d.type === 'minion' ? d.health : 0,
    maxHealth: d.type === 'minion' ? d.health : 0,
    keywords: (d.keywords || []).slice(),
    effects: d.effects || [],
    spell: d.spell || null,
    canAttack: false, hasAttacked: false, owner: owner || 'A'
  };
}

/* ---------------- 数据 / 解析 ---------------- */
test('卡组：20 张，总费用 38 / 57', () => {
  const a = Analysis.deckCostStats(DATA.DECKS.A.cards);
  const b = Analysis.deckCostStats(DATA.DECKS.B.cards);
  assert(a.count === 20 && a.totalCost === 38, 'A deck stats ' + JSON.stringify(a));
  assert(b.count === 20 && b.totalCost === 57, 'B deck stats ' + JSON.stringify(b));
  approx(a.avgCost, 1.90, 1e-9);
  approx(b.avgCost, 2.85, 1e-9);
  Object.keys(DATA.CARD_BY_ID).forEach(id => assert(DATA.CARD_BY_ID[id], 'missing ' + id));
  assert(DATA.CARDS.length === 21, '21 cards');
});

test('费用-价值拟合：调参后 V ≈ 1.886 + 1.564C，R² ≈ 0.988', () => {
  const fit = Analysis.baselineFit();
  approx(fit.a, 1.8857142857, 1e-6);
  approx(fit.b, 1.5642857143, 1e-6);
  approx(fit.r2, 0.9879699248, 1e-6);
  const mins = Analysis.analyzeMinions();
  assert(mins.length === 16, '16 minions');
  const get = id => mins.find(m => m.id === id);
  approx(get('C01').total, 3.25, 1e-9);
  approx(get('C01').deviation, -0.20, 1e-9);
  approx(get('C03').total, 7.00, 1e-9);
  approx(get('C05').total, 5.25, 1e-9);
  approx(get('C05').curve, 5.0142857143, 1e-6);
  approx(get('C09').pct, 8.695652, 1e-3);
  approx(get('C10').total, 2.75, 1e-9);
  approx(get('C11').total, 4.25, 1e-9);
  approx(get('C12').total, 4.25, 1e-9);
  approx(get('C13').total, 2.50, 1e-9);
  approx(get('C14').total, 5.00, 1e-9);
  approx(get('C16').total, 9.50, 1e-9);
  approx(get('C18').total, 7.75, 1e-9);
  approx(get('C20').total, 6.00, 1e-9);
  approx(get('C21').total, 4.50, 1e-9);
  const normal = mins.filter(m => m.status === '正常');
  const under = mins.filter(m => m.status === '亏模');
  assert(normal.length === 12, '12 normal, got ' + normal.length);
  assert(under.length === 4, '4 under-curve utility cards, got ' + under.length);
  under.forEach(m => assert(['C10', 'C11', 'C12', 'C13'].indexOf(m.id) !== -1, 'unexpected under-curve ' + m.id));
  const spells = Analysis.analyzeSpells();
  assert(spells.length === 5, '5 spells');
  const shot = spells.find(s => s.id === 'C19');
  approx(shot.effectValue, 2.0, 1e-9);
  const heal = spells.find(s => s.id === 'C08');
  approx(heal.effectValue, 2.25, 1e-9);
  approx(heal.deviation, -1.2, 1e-9);
  assert(heal.status === '节奏让位', 'heal status');
  const fb = spells.find(s => s.id === 'C06');
  assert(fb.status === '节奏让位', 'fireball status');
});

test('超几何：N=20 的概率表', () => {
  approx(Analysis.hypergeometricAtLeastOne(20, 1, 3), 0.15, 1e-9);
  approx(Analysis.hypergeometricAtLeastOne(20, 2, 3), 0.2842105263, 1e-6);
  approx(Analysis.hypergeometricAtLeastOne(20, 3, 3), 0.4035087719, 1e-6);
  approx(Analysis.hypergeometricAtLeastOne(20, 1, 8), 0.40, 1e-9);
  approx(Analysis.hypergeometricAtLeastOne(20, 2, 8), 0.6526315789, 1e-6);
  approx(Analysis.hypergeometricAtLeastOne(20, 1, 12), 0.60, 1e-9);
  approx(Analysis.hypergeometricAtLeastOne(20, 2, 12), 0.8526315789, 1e-6);
});

/* ---------------- 开局 / 回合 ---------------- */
test('开局：先手 3+1 张、后手 5 张，首回合 1 费', () => {
  ['A', 'B'].forEach(first => {
    const s = newGame(first, 12345);
    assert(s.turn === 1, 'turn=1');
    assert(s.active === first, 'active=first');
    assert(s.heroes[first].energy === 1, 'first energy 1');
    assert(s.sideTurns[first] === 1, 'sideTurns first 1');
    assert(s.hands[first].length === 4, 'first hand 4, got ' + s.hands[first].length);
    assert(s.hands[Engine.other(first)].length === 5, 'second hand 5, got ' + s.hands[Engine.other(first)].length);
    assert(s.decks[first].length === 16, 'first deck 16');
    assert(s.decks[Engine.other(first)].length === 15, 'second deck 15');
  });
});

test('后手第一个回合：1 基础能量 + 1 硬币 = 2 费', () => {
  const s = newGame('A', 123);
  Engine.applyAction(s, { type: 'endTurn', side: 'A' });
  assert(s.active === 'B', 'active B');
  assert(s.turn === 2, 'turn 2');
  assert(s.sideTurns.B === 1, 'B sideTurns 1');
  assert(s.heroes.B.energy === 2, 'B energy 2 (1 + coin), got ' + s.heroes.B.energy);
  assert(s.hands.B.length === 6, 'B hand 6 (opening 5 + draw 1), got ' + s.hands.B.length);
  // 后手第二个回合不再有硬币：2 基础能量
  Engine.applyAction(s, { type: 'endTurn', side: 'B' });
  Engine.applyAction(s, { type: 'endTurn', side: 'A' });
  assert(s.active === 'B' && s.sideTurns.B === 2, 'B second turn');
  assert(s.heroes.B.energy === 2, 'B second turn energy 2, got ' + s.heroes.B.energy);
});

function newGame(first, seed) {
  return Engine.createGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, seed, first);
}

/* ---------------- 出牌 / 法术 ---------------- */
test('治疗术：1 费回 3，不溢出', () => {
  const s = newGame('A', 2);
  s.heroes.A.energy = 10;
  s.heroes.A.hp = 20;
  s.hands.A = [makeCard('C08', 'A')];
  const r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(r.ok, r.reason);
  assert(s.heroes.A.hp === 23, 'hp 23, got ' + s.heroes.A.hp);
  assert(s.heroes.A.energy === 9, 'energy 9');
  assert(s.stats.healingDone.A === 3, 'healingDone 3');

  s.hands.A = [makeCard('C08', 'A')];
  s.heroes.A.hp = 29;
  const r2 = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(r2.ok, r2.reason);
  assert(s.heroes.A.hp === 30, 'hp capped 30');
  assert(s.stats.healingDone.A === 4, 'healingDone 4');
});

test('法术减费：奥术学徒光环可叠加，最低 0', () => {
  const s = newGame('A', 1);
  s.heroes.A.energy = 10;
  s.boards.A = [];
  s.hands.A = [makeCard('C12', 'A'), makeCard('C12', 'A'), makeCard('C06', 'A')];
  let r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(r.ok, r.reason);
  assert(s.heroes.A.energy === 8, 'energy 8');
  assert(Engine.getSpellCost(s, 'A', s.hands.A[1]) === 1, 'fireball cost 1');
  r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null }); // second apprentice (hand is now [C12, C06])
  assert(r.ok, r.reason);
  assert(Engine.getSpellCost(s, 'A', s.hands.A[0]) === 0, 'fireball cost 0 with 2 apprentices');
  s.heroes.A.energy = 10;
  s.hands.A = [makeCard('C08', 'A')];
  assert(Engine.getSpellCost(s, 'A', s.hands.A[0]) === 0, 'heal cost min 0');
});

test('火球：2 费打 3，可打脸或随从', () => {
  const s = newGame('A', 1);
  s.heroes.A.energy = 10;
  s.hands.A = [makeCard('C06', 'A')];
  s.boards.B = [];
  let r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: { kind: 'enemyHero' } });
  assert(r.ok, r.reason);
  assert(s.heroes.B.hp === 27, 'enemy hp 27');
  assert(s.heroes.A.energy === 8, 'energy 8');
  s.hands.A = [makeCard('C06', 'A')];
  const m = makeCard('C01', 'B'); // 1/3 正好被 3 点伤害击杀
  s.boards.B = [m];
  r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: { kind: 'enemyMinion', uid: m.uid } });
  assert(r.ok, r.reason);
  assert(s.boards.B.length === 0, '1/3 killed by fireball');
});

test('嘲讽：只能攻击嘲讽随从，不能打脸', () => {
  const s = newGame('A', 1);
  s.active = 'A'; s.over = false;
  s.hands.A = []; s.hands.B = [];
  const atk = makeCard('C01', 'A'); atk.canAttack = true; atk.attack = 3; atk.health = 3;
  const taunt = makeCard('C10', 'B');
  const other2 = makeCard('C01', 'B');
  s.boards.A = [atk]; s.boards.B = [taunt, other2];
  let v = Engine.validateAction(s, { type: 'attack', side: 'A', attackerUid: atk.uid, target: { kind: 'hero' } });
  assert(!v.ok, 'hero should be blocked by taunt');
  v = Engine.validateAction(s, { type: 'attack', side: 'A', attackerUid: atk.uid, target: { kind: 'minion', uid: other2.uid } });
  assert(!v.ok, 'non-taunt should be blocked');
  const acts = Engine.getLegalActions(s, 'A').filter(a => a.type === 'attack');
  assert(acts.length === 1 && acts[0].target.uid === taunt.uid, 'only taunt attack legal');
  const r = Engine.applyAction(s, { type: 'attack', side: 'A', attackerUid: atk.uid, target: { kind: 'minion', uid: taunt.uid } });
  assert(r.ok, r.reason);
  assert(s.boards.B.length === 1 && s.boards.B[0].uid === other2.uid, 'taunt died');
  assert(atk.health === 2, 'attacker took 1');
});

test('召唤失调 / 冲锋', () => {
  const s = newGame('A', 1);
  s.heroes.A.energy = 10; s.boards.A = []; s.boards.B = [];
  s.hands.A = [makeCard('C05', 'A')];
  Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(s.boards.A[0].canAttack === true, 'charge can attack immediately');

  const s2 = newGame('A', 1);
  s2.heroes.A.energy = 10; s2.boards.A = []; s2.boards.B = [];
  s2.hands.A = [makeCard('C01', 'A')];
  Engine.applyAction(s2, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(s2.boards.A[0].canAttack === false, 'normal minion cannot attack immediately');
  const v = Engine.validateAction(s2, { type: 'attack', side: 'A', attackerUid: s2.boards.A[0].uid, target: { kind: 'hero' } });
  assert(!v.ok, 'summoning sickness should block');
});

test('秘藏银行家：战吼复制友方随从并洗入牌库', () => {
  const s = newGame('A', 5);
  s.heroes.A.energy = 10;
  s.boards.A = []; s.boards.B = [];
  s.hands.A = [makeCard('C11', 'A'), makeCard('C11', 'A')];
  let r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(r.ok, r.reason);
  assert(s.boards.A.length === 1, 'first banker on board');
  const firstUid = s.boards.A[0].uid;
  const deckBefore = s.decks.A.length;
  // 有友方随从时必须指定目标
  let v = Engine.validateAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(!v.ok, 'should require friendly target');
  r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: { kind: 'friendlyMinion', uid: firstUid } });
  assert(r.ok, r.reason);
  assert(s.decks.A.length === deckBefore + 1, 'copy shuffled into deck');
  assert(s.stats.bankerCasts.A === 1, 'bankerCasts 1');
  const copies = s.decks.A.filter(c => c.defId === 'C11').length;
  assert(copies >= 1, 'copy is C11');
});

test('烈焰风暴：6 费对敌方随从 3 伤，不打英雄', () => {
  const s = newGame('A', 3);
  s.heroes.A.energy = 10;
  s.boards.A = []; s.boards.B = [];
  s.hands.A = [makeCard('C17', 'A')];
  s.boards.B = [makeCard('C01', 'B'), makeCard('C09', 'B'), makeCard('C15', 'B')];
  const hpBefore = s.heroes.B.hp;
  const r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(r.ok, r.reason);
  assert(s.heroes.B.hp === hpBefore, 'hero untouched');
  assert(s.boards.B.length === 1 && s.boards.B[0].defId === 'C15', 'only 3/5 survives at 2 hp');
  assert(s.stats.flamestrikeHits.A === 3, 'hits 3');
  assert(s.stats.flamestrikeKills.A === 2, 'kills 2');
  assert(s.heroes.A.energy === 4, 'energy 4');
});

test('施法触发：拍卖师抽 1、魔力浮龙 +1 攻', () => {
  const s = newGame('A', 9);
  s.heroes.A.energy = 10;
  s.boards.A = [makeCard('C16', 'A'), makeCard('C13', 'A')];
  s.hands.A = [makeCard('C06', 'A')];
  s.boards.B = [];
  const handBefore = s.hands.A.length;
  const wyrm = s.boards.A[1];
  const r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: { kind: 'enemyHero' } });
  assert(r.ok, r.reason);
  assert(s.heroes.B.hp === 27, 'hero 27');
  assert(s.hands.A.length === handBefore, 'fireball -1, auctioneer draw +1 => same hand size, got ' + s.hands.A.length);
  assert(wyrm.attack === 2, 'wyrm attack 2, got ' + wyrm.attack);
  assert(s.stats.spellsCast.A === 1, 'spellsCast 1');
});

test('敌方施法不触发我方施法随从', () => {
  const s = newGame('B', 9);
  s.heroes.B.energy = 10;
  s.boards.A = [makeCard('C16', 'A'), makeCard('C13', 'A')];
  s.boards.B = [];
  s.hands.B = [makeCard('C06', 'B')];
  const handBefore = s.hands.B.length;
  const r = Engine.applyAction(s, { type: 'playCard', side: 'B', handIndex: 0, target: { kind: 'enemyHero' } });
  assert(r.ok, r.reason);
  assert(s.hands.B.length === handBefore - 1, 'B hand decreased by 1');
  assert(s.boards.A[0].uid && s.boards.A[1].attack === 1, 'A wyrm not buffed');
});

test('战地工程师：战吼抽 1', () => {
  const s = newGame('A', 8);
  s.heroes.A.energy = 10;
  s.boards.A = []; s.boards.B = [];
  s.hands.A = [makeCard('C14', 'A')];
  const deckBefore = s.decks.A.length;
  const r = Engine.applyAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(r.ok, r.reason);
  assert(s.decks.A.length === deckBefore - 1, 'drew 1');
  assert(s.hands.A.length === 1, 'hand 1 after playing engineer and drawing');
});

test('亡语：战利品贮藏者死亡后抽 1 张牌', () => {
  const s = newGame('B', 7);
  s.active = 'B'; s.over = false;
  s.heroes.B.energy = 10;
  s.hands.B = [makeCard('C06', 'B')];
  s.boards.B = [];
  s.boards.A = [makeCard('C21', 'A')];
  s.hands.A = [];
  s.decks.A = [makeCard('C01', 'A')];
  const uid = s.boards.A[0].uid;
  const r = Engine.applyAction(s, { type: 'playCard', side: 'B', handIndex: 0, target: { kind: 'enemyMinion', uid: uid } });
  assert(r.ok, r.reason);
  assert(s.boards.A.length === 0, 'loot hoarder died');
  assert(s.hands.A.length === 1 && s.decks.A.length === 0, 'deathrattle drew 1 card');
});

test('random 策略可完整跑完一局', () => {
  const s = Sim.runGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 123, 'A', 'random', 'random', false);
  assert(s.winner === 'A' || s.winner === 'B' || s.winner === 'draw', 'winner valid');
  assert(s.turn >= 1, 'turn');
});

test('疲劳：抽空受到递增伤害并可致死', () => {
  const s = newGame('A', 11);
  s.decks.A = [];
  s.fatigue.A = 0;
  s.heroes.A.hp = 1;
  s.active = 'B';
  s.over = false;
  s.hands.B = []; s.boards.B = [];
  const r = Engine.applyAction(s, { type: 'endTurn', side: 'B' });
  assert(r.ok, r.reason);
  assert(s.turn === 2 && s.active === 'A', 'now A turn');
  assert(s.fatigue.A === 1, 'fatigue 1');
  assert(s.heroes.A.hp === 0, 'died from fatigue');
  assert(s.over && s.winner === 'B', 'winner B');
});

test('能量不足 / 非法目标 / 非当前行动方', () => {
  const s = newGame('A', 1);
  s.heroes.A.energy = 1;
  s.hands.A = [makeCard('C06', 'A')];
  let v = Engine.validateAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: { kind: 'enemyHero' } });
  assert(!v.ok, 'not enough energy');
  s.heroes.A.energy = 10;
  v = Engine.validateAction(s, { type: 'playCard', side: 'A', handIndex: 0, target: null });
  assert(!v.ok, 'fireball requires target');
  v = Engine.validateAction(s, { type: 'endTurn', side: 'B' });
  assert(!v.ok, 'not active side');
});

test('AI 满血时不打治疗术', () => {
  const s = newGame('A', 4);
  s.heroes.A.energy = 10;
  s.heroes.A.heroPowerUsed = true;
  s.boards.A = []; s.boards.B = [];
  s.hands.A = [makeCard('C08', 'A')];
  const a = AI.chooseBestAction(s, 'A', 'control');
  assert(a === null, 'should not choose heal at full hp, got ' + JSON.stringify(a));
  s.heroes.A.hp = 20;
  const a2 = AI.chooseBestAction(s, 'A', 'control');
  assert(a2 && a2.type === 'playCard', 'should heal when damaged');
});

test('确定性：同 seed 同结果', () => {
  const a = Sim.runGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 20261229, 'A', 'aggro', 'control', true);
  const b = Sim.runGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 20261229, 'A', 'aggro', 'control', true);
  assert(a.winner === b.winner, 'winner');
  assert(a.turn === b.turn, 'turn');
  assert(JSON.stringify(a.stats) === JSON.stringify(b.stats), 'stats');
  assert(JSON.stringify(a.log) === JSON.stringify(b.log), 'log');
  assert(a.log.length > 0, 'log exists');
});

test('蒙特卡洛 500 场：无异常、无平局、统计字段齐全', () => {
  const res = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 500, 20261229, { A: 'aggro', B: 'control' });
  assert(res.n === 500, 'n');
  assert(res.winsA + res.winsB + res.draws === 500, 'wins sum');
  assert(res.draws === 0, 'draws should be 0, got ' + res.draws);
  assert(res.avgRounds >= 1 && res.avgRounds <= 40, 'avgRounds sensible: ' + res.avgRounds);
  assert(res.totals.energySpent.A > 0 && res.totals.energySpent.B > 0, 'energy spent');
  assert(res.gamesWithDef.A.C01 > 0 && res.gamesWithDef.B.C08 > 0, 'played cards recorded');
});

test('lookahead：分支推演不污染真实状态与 RNG', () => {
  const s = newGame('A', 777);
  const twin = newGame('A', 777);
  s.heroes.A.energy = 10;
  s.boards.A = []; s.boards.B = [];
  s.hands.A = [makeCard('C05', 'A'), makeCard('C06', 'A')];
  const snap = JSON.stringify({
    heroes: s.heroes, hands: s.hands, decks: s.decks, boards: s.boards,
    stats: s.stats, turn: s.turn, active: s.active, fatigue: s.fatigue, nextUid: s.nextUid
  });
  const a = AI.chooseBestAction(s, 'A', 'lookahead');
  assert(a && a.type !== 'endTurn', 'should choose a real action, got ' + JSON.stringify(a));
  assert(JSON.stringify({
    heroes: s.heroes, hands: s.hands, decks: s.decks, boards: s.boards,
    stats: s.stats, turn: s.turn, active: s.active, fatigue: s.fatigue, nextUid: s.nextUid
  }) === snap, 'real state mutated');
  assert(s.rng.next() === twin.rng.next(), 'real RNG advanced');
});

test('lookahead：同 seed 可复现，小样本对局可正常结束', () => {
  const a = Sim.runGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 20261229, 'A', 'lookahead', 'lookahead', true);
  const b = Sim.runGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 20261229, 'A', 'lookahead', 'lookahead', true);
  assert(a.over && (a.winner === 'A' || a.winner === 'B'), 'game finishes with a winner');
  assert(a.winner === b.winner && a.turn === b.turn, 'winner/turn reproducible');
  assert(JSON.stringify(a.stats) === JSON.stringify(b.stats), 'stats reproducible');
  assert(JSON.stringify(a.log) === JSON.stringify(b.log), 'log reproducible');
  const res = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 20, 20261229, { A: 'lookahead', B: 'lookahead' });
  assert(res.n === 20 && res.winsA + res.winsB + res.draws === 20, 'wins sum');
  assert(res.draws === 0, 'no draws in smoke sample');
  assert(res.avgRounds >= 1 && res.avgRounds <= 40, 'avgRounds sensible: ' + res.avgRounds);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  failures.forEach(f => console.log('\n[' + f.name + ']\n' + (f.error.stack || f.error.message)));
  process.exit(1);
}
