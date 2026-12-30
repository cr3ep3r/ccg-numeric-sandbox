/*
 * analysis.js — 费用-价值曲线、超几何概率、费用分布等解析模块。
 * 纯函数，不依赖 DOM；供 UI 与 Node 工具共用。
 */
(function (global) {
  'use strict';
  var CCG = global.CCG || (global.CCG = {});
  var DATA = CCG.DATA;
  var PREM = DATA.PREMIUMS;

  function comb(n, k) {
    if (k < 0 || k > n) return 0;
    k = Math.min(k, n - k);
    var r = 1;
    for (var i = 1; i <= k; i++) r = r * (n - k + i) / i;
    return r;
  }

  /** 超几何：N 张牌库，K 张关键牌，抽 n 张，至少抽到 1 张关键牌的概率 */
  function hypergeometricAtLeastOne(N, K, n) {
    if (n <= 0 || K <= 0) return 0;
    if (n > N) n = N;
    return 1 - comb(N - K, n) / comb(N, n);
  }

  function probabilityTable(N) {
    var rows = [
      { label: '起手', n: 3 },
      { label: '第 3 回合', n: 6 },
      { label: '第 5 回合', n: 8 },
      { label: '第 7 回合', n: 10 }
    ];
    return rows.map(function (r) {
      return {
        label: r.label,
        n: r.n,
        K1: hypergeometricAtLeastOne(N, 1, r.n),
        K2: hypergeometricAtLeastOne(N, 2, r.n),
        K3: hypergeometricAtLeastOne(N, 3, r.n)
      };
    });
  }

  function probabilityCurve(N, K, from, to) {
    var out = [];
    for (var n = from; n <= to; n++) out.push({ x: n, y: hypergeometricAtLeastOne(N, K, n) });
    return out;
  }

  /** 最小二乘：points = [[x, y], ...]，返回 y = a + b x 与 R² */
  function fitLine(points) {
    var n = points.length;
    if (!n) return { a: 0, b: 0, r2: 0, n: 0 };
    var sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (var i = 0; i < n; i++) {
      sx += points[i][0];
      sy += points[i][1];
      sxy += points[i][0] * points[i][1];
      sxx += points[i][0] * points[i][0];
    }
    var denom = n * sxx - sx * sx;
    var b = denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
    var a = (sy - b * sx) / n;
    var ybar = sy / n;
    var ssTot = 0, ssRes = 0;
    for (i = 0; i < n; i++) {
      ssTot += Math.pow(points[i][1] - ybar, 2);
      ssRes += Math.pow(points[i][1] - (a + b * points[i][0]), 2);
    }
    var r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
    return { a: a, b: b, r2: r2, n: n };
  }

  function effectPremium(def) {
    var p = 0;
    var kw = def.keywords || [];
    if (kw.indexOf('charge') !== -1) p += PREM.charge;
    if (kw.indexOf('taunt') !== -1) p += PREM.taunt;
    var effects = def.effects || [];
    for (var i = 0; i < effects.length; i++) {
      var ef = effects[i];
      if (ef.kind === 'battlecry' && ef.effect) {
        if (ef.effect.kind === 'draw') p += PREM.battlecryDrawPerCard * (ef.effect.value || 1);
        else if (ef.effect.kind === 'shuffleCopy') p += PREM.shuffleCopy;
      } else if (ef.kind === 'spellCostReduction') {
        p += PREM.spellCostReduction;
      } else if (ef.kind === 'onSpellCast' && ef.effect) {
        if (ef.effect.kind === 'buffSelfAttack') p += PREM.spellCastAttack;
        else if (ef.effect.kind === 'draw') p += PREM.spellCastDraw * (ef.effect.value || 1);
      } else if (ef.kind === 'deathrattle' && ef.effect) {
        if (ef.effect.kind === 'draw') p += PREM.deathrattleDrawPerCard * (ef.effect.value || 1);
      }
    }
    return p;
  }

  function analyzeMinions(cards) {
    cards = cards || DATA.CARDS;
    var fit = baselineFit(cards);
    return cards.filter(function (c) { return c.type === 'minion'; }).map(function (def) {
      var body = (def.attack || 0) + 0.75 * (def.health || 0);
      var premium = effectPremium(def);
      var total = body + premium;
      var curve = fit.a + fit.b * def.cost;
      var deviation = total - curve;
      var pct = curve ? deviation / curve * 100 : 0;
      var status = Math.abs(pct) <= 15 ? '正常' : (pct > 15 ? '超模' : '亏模');
      return {
        id: def.id, name: def.name, cost: def.cost, attack: def.attack, health: def.health,
        keywords: def.keywords || [], text: def.text || '',
        body: body, premium: premium, total: total, curve: curve,
        deviation: deviation, pct: pct,
        isBaseline: DATA.BASELINE_MINION_IDS.indexOf(def.id) !== -1,
        status: status
      };
    });
  }

  function analyzeSpells(cards) {
    cards = cards || DATA.CARDS;
    var fit = baselineFit(cards);
    return cards.filter(function (c) { return c.type === 'spell'; }).map(function (def) {
      var sp = def.spell;
      var value = null;
      if (sp.kind === 'damage') value = sp.value * 1.0;
      else if (sp.kind === 'heal') value = sp.value * 0.75;
      else if (sp.kind === 'draw') value = sp.value * 1.5;
      // aoeEnemyMinions: 不套用单卡线性模型
      var curve = fit.a + fit.b * def.cost;
      var dev = value === null ? null : value - curve;
      var pct = value === null ? null : dev / curve * 100;
      var status;
      if (value === null) status = 'AOE · 单独评估';
      else if (pct > 15) status = '超模';
      else if (pct < -15) status = '节奏让位';
      else status = '正常';
      return {
        id: def.id, name: def.name, cost: def.cost, text: def.text || '',
        effectValue: value, curve: curve, deviation: dev, pct: pct, status: status
      };
    });
  }

  function baselineFit(cards) {
    cards = cards || DATA.CARDS;
    var byId = {};
    cards.forEach(function (c) { byId[c.id] = c; });
    var pts = DATA.BASELINE_MINION_IDS.map(function (id) {
      var def = byId[id];
      return [def.cost, (def.attack || 0) + 0.75 * (def.health || 0)];
    });
    return fitLine(pts);
  }

  function deckCostStats(deckList, defs) {
    defs = defs || DATA.CARD_BY_ID;
    var count = 0, totalCost = 0, dist = {};
    for (var i = 0; i < deckList.length; i++) {
      var defId = deckList[i][0];
      var qty = deckList[i][1];
      var def = defs[defId];
      if (!def) continue;
      count += qty;
      totalCost += def.cost * qty;
      dist[def.cost] = (dist[def.cost] || 0) + qty;
    }
    return {
      count: count,
      totalCost: totalCost,
      avgCost: count ? totalCost / count : 0,
      dist: dist
    };
  }

  var API = {
    comb: comb,
    hypergeometricAtLeastOne: hypergeometricAtLeastOne,
    probabilityTable: probabilityTable,
    probabilityCurve: probabilityCurve,
    fitLine: fitLine,
    effectPremium: effectPremium,
    analyzeMinions: analyzeMinions,
    analyzeSpells: analyzeSpells,
    baselineFit: baselineFit,
    deckCostStats: deckCostStats
  };

  CCG.Analysis = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
