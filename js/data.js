/*
 * data.js — 卡表 / 卡组 / 规则常量（v0.3，21 张卡，20 张牌库）。
 * 浏览器挂到 CCG.DATA；Node 中可直接 require。
 */
(function (global) {
  'use strict';
  var CCG = global.CCG || (global.CCG = {});

  var RULES = {
    HERO_HP: 30,
    DECK_SIZE: 20,
    OPENING_FIRST: 3,
    OPENING_SECOND: 5,
    HAND_LIMIT: 10,
    BOARD_LIMIT: 7,
    MAX_ENERGY: 10,
    HERO_POWER_COST: 2,
    HERO_POWER_DAMAGE: 1,
    SECOND_PLAYER_COIN: 1,
    MAX_TURNS: 400
  };

  var CARDS = [
    { id: 'C01', name: '新兵', cost: 1, type: 'minion', attack: 1, health: 3, keywords: [], effects: [], text: '白板随从' },
    { id: 'C02', name: '卫兵', cost: 2, type: 'minion', attack: 2, health: 4, keywords: [], effects: [], text: '白板随从' },
    { id: 'C03', name: '骑士', cost: 3, type: 'minion', attack: 4, health: 4, keywords: [], effects: [], text: '白板随从' },
    { id: 'C04', name: '巨兽', cost: 5, type: 'minion', attack: 5, health: 6, keywords: [], effects: [], text: '白板随从' },
    { id: 'C05', name: '冲锋兵', cost: 2, type: 'minion', attack: 3, health: 1, keywords: ['charge'], effects: [], text: '冲锋' },
    { id: 'C06', name: '火球', cost: 2, type: 'spell', spell: { kind: 'damage', value: 3, target: 'enemy' }, text: '对敌方随从或英雄造成 3 点伤害' },
    { id: 'C07', name: '奥术智慧', cost: 3, type: 'spell', spell: { kind: 'draw', value: 2 }, text: '抽 2 张牌' },
    { id: 'C08', name: '治疗术', cost: 1, type: 'spell', spell: { kind: 'heal', value: 3, target: 'friendlyHero' }, text: '恢复己方英雄 3 点生命' },
    { id: 'C09', name: '狂热者', cost: 1, type: 'minion', attack: 3, health: 1, keywords: [], effects: [], text: '偏进攻的 1 费白板' },
    { id: 'C10', name: '持盾侍从', cost: 1, type: 'minion', attack: 1, health: 2, keywords: ['taunt'], effects: [], text: '嘲讽' },
    { id: 'C11', name: '秘藏银行家', cost: 2, type: 'minion', attack: 2, health: 2, keywords: [], effects: [{ kind: 'battlecry', effect: { kind: 'shuffleCopy', target: 'friendlyMinion' } }], text: '战吼：选择另一个友方随从，将它的一个复制洗入你的牌库' },
    { id: 'C12', name: '奥术学徒', cost: 2, type: 'minion', attack: 2, health: 2, keywords: [], effects: [{ kind: 'spellCostReduction', value: 1 }], text: '你的法术费用减少（1）' },
    { id: 'C13', name: '魔力浮龙', cost: 1, type: 'minion', attack: 1, health: 1, keywords: [], effects: [{ kind: 'onSpellCast', effect: { kind: 'buffSelfAttack', value: 1 } }], text: '每当你施放一个法术，获得 +1 攻击力' },
    { id: 'C14', name: '战地工程师', cost: 2, type: 'minion', attack: 2, health: 2, keywords: [], effects: [{ kind: 'battlecry', effect: { kind: 'draw', value: 1 } }], text: '战吼：抽 1 张牌' },
    { id: 'C15', name: '持盾卫士', cost: 4, type: 'minion', attack: 3, health: 5, keywords: ['taunt'], effects: [], text: '嘲讽' },
    { id: 'C16', name: '拍卖师', cost: 5, type: 'minion', attack: 4, health: 4, keywords: [], effects: [{ kind: 'onSpellCast', effect: { kind: 'draw', value: 1 } }], text: '每当你施放一个法术，抽 1 张牌' },
    { id: 'C17', name: '烈焰风暴', cost: 6, type: 'spell', spell: { kind: 'aoeEnemyMinions', value: 3 }, text: '对所有敌方随从造成 3 点伤害' },
    { id: 'C18', name: '狮鹫', cost: 4, type: 'minion', attack: 4, health: 5, keywords: [], effects: [], text: '白板随从；补 4 费曲线空档' },
    { id: 'C19', name: '奥术射击', cost: 1, type: 'spell', spell: { kind: 'damage', value: 2, target: 'enemy' }, text: '对敌方随从或英雄造成 2 点伤害' },
    { id: 'C20', name: '盾卫', cost: 3, type: 'minion', attack: 2, health: 5, keywords: ['taunt'], effects: [], text: '嘲讽' },
    { id: 'C21', name: '战利品贮藏者', cost: 2, type: 'minion', attack: 2, health: 2, keywords: [], effects: [{ kind: 'deathrattle', effect: { kind: 'draw', value: 1 } }], text: '亡语：抽 1 张牌' }
  ];

  // 每组为 [卡牌 id, 数量]
  var DECKS = {
    A: {
      id: 'A',
      name: '快攻',
      cards: [
        ['C01', 3], ['C09', 2], ['C05', 3], ['C02', 3],
        ['C14', 3], ['C06', 3], ['C03', 3]
      ]
    },
    B: {
      id: 'B',
      name: '控制 / 法术组合',
      cards: [
        ['C10', 2], ['C13', 2], ['C08', 2], ['C12', 2], ['C06', 2],
        ['C11', 1], ['C07', 2], ['C15', 2], ['C04', 2], ['C16', 1], ['C17', 2]
      ]
    }
  };

  // 用于费用-价值拟合的 4 张基准白板（C09 狂热者作为 +10% 的偏进攻白板单独展示）
  var BASELINE_MINION_IDS = ['C01', 'C02', 'C03', 'C04'];

  // 效果溢价（初始假设，见数值设计文档 2.1）
  var PREMIUMS = {
    charge: 1.50,
    taunt: 0.25,
    battlecryDrawPerCard: 1.50,
    shuffleCopy: 0.75,
    spellCostReduction: 0.75,
    spellCastAttack: 0.75,
    spellCastDraw: 2.50,
    deathrattleDrawPerCard: 1.00
  };

  var CARD_BY_ID = {};
  CARDS.forEach(function (c) { CARD_BY_ID[c.id] = c; });

  var API = {
    RULES: RULES,
    CARDS: CARDS,
    CARD_BY_ID: CARD_BY_ID,
    DECKS: DECKS,
    BASELINE_MINION_IDS: BASELINE_MINION_IDS,
    PREMIUMS: PREMIUMS
  };

  CCG.DATA = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
