/*
 * ai.js — 确定性策略 AI：aggro / control 贪心、random、lookahead（回合内前瞻）。
 * 只通过 Engine.getLegalActions / Engine.applyAction 行动；同分用固定 tieKey 排序。
 */
(function (global) {
  'use strict';
  var CCG = global.CCG || (global.CCG = {});
  var Engine = CCG.Engine;
  var DATA = CCG.DATA;
  var RULES = DATA.RULES;

  var WEIGHTS = {
    aggro: { face: 2.0, trade: 1.0, board: 1.5, draw: 0.5, heal: 0.3, manaWaste: 0.5 },
    control: { face: 0.5, trade: 2.0, board: 1.0, draw: 1.2, heal: 1.5, manaWaste: 0.5 }
  };

  // control 对 combo 组件的启发式加分（避免单回合场面价值低而永远不打）
  var COMBO_BONUS = { C12: 1.0, C16: 1.0, C13: 0.5 };

  function weightsOf(policy) {
    return WEIGHTS[policy] || WEIGHTS.control;
  }

  function minionValue(m) {
    return m.attack + 0.75 * m.health + (m.keywords.indexOf('taunt') !== -1 ? 0.25 : 0);
  }

  function tradeValue(attacker, target) {
    var targetDead = target.health <= attacker.attack;
    var attackerDead = attacker.health <= target.attack;

    var targetVal = target.attack + 0.75 * target.health + (target.keywords.indexOf('taunt') !== -1 ? 0.25 : 0);
    var attackerVal = attacker.attack + 0.75 * attacker.maxHealth;

    var gain = targetDead ? targetVal : Math.min(attacker.attack, target.health) * 0.6;
    var loss = attackerDead ? attackerVal : Math.min(target.attack, attacker.health) * 0.35;
    var tv = gain - loss;
    if (targetDead && target.keywords.indexOf('taunt') !== -1) tv += 1.0;
    return tv;
  }

  /**
   * 本回合可打到敌方英雄的伤害上限（攻击者 + 手牌直伤法术 + 英雄技能）。
   * 仅用于“能斩杀就优先斩杀”的快速判断，不做完整搜索。
   */
  function facePotential(state, side) {
    var opp = Engine.other(side);
    var dmg = 0;
    var i;

    if (!Engine.hasTaunt(state, opp)) {
      for (i = 0; i < state.boards[side].length; i++) {
        var m = state.boards[side][i];
        if (m.canAttack && !m.hasAttacked && m.attack > 0) dmg += m.attack;
      }
    }

    var energy = state.heroes[side].energy;
    var spells = [];
    for (i = 0; i < state.hands[side].length; i++) {
      var c = state.hands[side][i];
      if (c.type === 'spell' && c.spell && c.spell.kind === 'damage') {
        spells.push({ dmg: c.spell.value, cost: Engine.getSpellCost(state, side, c) });
      }
    }
    spells.sort(function (a, b) {
      var ra = a.dmg / Math.max(1, a.cost);
      var rb = b.dmg / Math.max(1, b.cost);
      return rb - ra || b.dmg - a.dmg;
    });
    for (i = 0; i < spells.length; i++) {
      if (spells[i].cost <= energy) {
        dmg += spells[i].dmg;
        energy -= spells[i].cost;
      }
    }
    if (energy >= RULES.HERO_POWER_COST && !state.heroes[side].heroPowerUsed) dmg += RULES.HERO_POWER_DAMAGE;
    return dmg;
  }

  function hasOnSpellCast(state, side, effectKind) {
    var board = state.boards[side];
    for (var i = 0; i < board.length; i++) {
      var effects = board[i].effects || [];
      for (var j = 0; j < effects.length; j++) {
        if (effects[j].kind === 'onSpellCast' && effects[j].effect && effects[j].effect.kind === effectKind) return true;
      }
    }
    return false;
  }

  function scoreAction(state, side, action, policy, lethal) {
    var w = weightsOf(policy);
    var opp = Engine.other(side);
    var me = state.heroes[side];
    var enemy = state.heroes[opp];
    var i;

    if (action.type === 'attack') {
      var attacker = null;
      for (i = 0; i < state.boards[side].length; i++) {
        if (state.boards[side][i].uid === action.attackerUid) { attacker = state.boards[side][i]; break; }
      }
      if (!attacker) return -Infinity;

      if (action.target.kind === 'hero') {
        var s = attacker.attack * w.face;
        if (lethal || attacker.attack >= enemy.hp) s += 1000;
        return s;
      }
      var target = null;
      for (i = 0; i < state.boards[opp].length; i++) {
        if (state.boards[opp][i].uid === action.target.uid) { target = state.boards[opp][i]; break; }
      }
      if (!target) return -Infinity;
      return tradeValue(attacker, target) * w.trade;
    }

    if (action.type === 'heroPower') {
      var hpScore = RULES.HERO_POWER_DAMAGE * w.face;
      if (lethal || RULES.HERO_POWER_DAMAGE >= enemy.hp) hpScore += 1000;
      return hpScore;
    }

    if (action.type === 'playCard') {
      var card = state.hands[side][action.handIndex];
      if (!card) return -Infinity;

      if (card.type === 'spell') {
        var eff = card.spell;
        var score = 0;

        // 己方已有施法触发随从时，法术的附加收益
        if (hasOnSpellCast(state, side, 'draw')) score += 1.5 * w.draw;
        if (hasOnSpellCast(state, side, 'buffSelfAttack')) score += 0.5 * w.board;

        if (eff.kind === 'damage') {
          if (action.target && action.target.kind === 'enemyHero') {
            if (lethal || eff.value >= enemy.hp) return 1000 + eff.value * w.face;
            return score + eff.value * w.face;
          }
          var dTarget = null;
          if (action.target) {
            for (i = 0; i < state.boards[opp].length; i++) {
              if (state.boards[opp][i].uid === action.target.uid) { dTarget = state.boards[opp][i]; break; }
            }
          }
          if (!dTarget) return -Infinity;
          var tVal = dTarget.attack + 0.75 * dTarget.health + (dTarget.keywords.indexOf('taunt') !== -1 ? 0.25 : 0);
          var gain = eff.value >= dTarget.health ? tVal : eff.value * 0.6;
          score += gain * w.trade;
          if (eff.value >= dTarget.health && dTarget.keywords.indexOf('taunt') !== -1) score += 1.0 * w.trade;
          return score;
        }

        if (eff.kind === 'heal') {
          var actual = Math.max(0, Math.min(eff.value, me.maxHp - me.hp));
          if (actual <= 0) return 0;
          score += actual * 0.75 * w.heal;
          if (me.hp <= 12) score *= 1.5;
          return score;
        }

        if (eff.kind === 'draw') {
          score += eff.value * 1.5 * w.draw;
          var deckLeft = state.decks[side].length;
          if (deckLeft < eff.value) score -= (eff.value - deckLeft) * (me.hp <= 5 ? 10 : 2);
          return score;
        }

        if (eff.kind === 'aoeEnemyMinions') {
          if (state.boards[opp].length === 0) return 0;
          var clear = 0;
          for (i = 0; i < state.boards[opp].length; i++) {
            var em = state.boards[opp][i];
            if (em.health <= eff.value) clear += em.attack + 0.75 * em.health + (em.keywords.indexOf('taunt') !== -1 ? 0.25 : 0);
            else clear += eff.value * 0.6;
          }
          score += clear * w.trade;
          if (state.boards[opp].length >= 2) score += 0.5 * w.trade;
          return score;
        }
        return score;
      }

      if (card.type === 'minion') {
        var def = state.defs[card.defId];
        var base = (def.attack || 0) + 0.75 * (def.health || 0);
        if ((def.keywords || []).indexOf('charge') !== -1) base += 1.5;
        if ((def.keywords || []).indexOf('taunt') !== -1) base += 0.25;
        var s = base * w.board;

        var spellsInHand = 0;
        for (i = 0; i < state.hands[side].length; i++) {
          if (i !== action.handIndex && state.hands[side][i].type === 'spell') spellsInHand++;
        }

        var effects = def.effects || [];
        for (i = 0; i < effects.length; i++) {
          var ef = effects[i];
          if (ef.kind === 'battlecry' && ef.effect) {
            if (ef.effect.kind === 'draw') {
              s += ef.effect.value * 1.5 * w.draw;
            } else if (ef.effect.kind === 'shuffleCopy') {
              var copyTarget = null;
              if (action.target) {
                for (var t = 0; t < state.boards[side].length; t++) {
                  if (state.boards[side][t].uid === action.target.uid) { copyTarget = state.boards[side][t]; break; }
                }
              }
              if (copyTarget) s += (0.4 + 0.15 * (copyTarget.attack + 0.75 * copyTarget.health)) * w.board;
            }
          } else if (ef.kind === 'spellCostReduction') {
            s += (0.75 + 0.25 * spellsInHand) * w.board;
          } else if (ef.kind === 'onSpellCast' && ef.effect) {
            if (ef.effect.kind === 'draw') s += 2.0 * w.draw;
            else if (ef.effect.kind === 'buffSelfAttack') s += 0.75 * w.board;
          } else if (ef.kind === 'deathrattle' && ef.effect) {
            if (ef.effect.kind === 'draw') s += ef.effect.value * 1.5 * w.draw * 0.6;
          }
        }

        if (policy === 'control') {
          s += COMBO_BONUS[def.id] || 0;
          if ((def.keywords || []).indexOf('taunt') !== -1 && state.boards[opp].length > 0) s += 0.25;
        }
        return s;
      }
    }
    return 0;
  }

  /* ---------------- 一步前瞻（lookahead） ---------------- */
  function cloneCardForLookahead(c) {
    return {
      uid: c.uid, defId: c.defId, name: c.name, type: c.type, cost: c.cost,
      attack: c.attack, health: c.health, maxHealth: c.maxHealth,
      keywords: c.keywords, effects: c.effects, spell: c.spell,
      canAttack: c.canAttack, hasAttacked: c.hasAttacked, owner: c.owner
    };
  }

  function cloneStateForLookahead(state) {
    return {
      seed: state.seed,
      rng: state.rng.clone(),
      defs: state.defs,
      turn: state.turn, active: state.active, firstPlayer: state.firstPlayer,
      over: state.over, winner: state.winner,
      heroes: { A: Object.assign({}, state.heroes.A), B: Object.assign({}, state.heroes.B) },
      decks: { A: state.decks.A.map(cloneCardForLookahead), B: state.decks.B.map(cloneCardForLookahead) },
      hands: { A: state.hands.A.map(cloneCardForLookahead), B: state.hands.B.map(cloneCardForLookahead) },
      boards: { A: state.boards.A.map(cloneCardForLookahead), B: state.boards.B.map(cloneCardForLookahead) },
      fatigue: { A: state.fatigue.A, B: state.fatigue.B },
      sideTurns: { A: state.sideTurns.A, B: state.sideTurns.B },
      turnDrawCount: { A: state.turnDrawCount.A, B: state.turnDrawCount.B },
      turnPlayCount: { A: state.turnPlayCount.A, B: state.turnPlayCount.B },
      stats: JSON.parse(JSON.stringify(state.stats)),
      log: [],
      logging: false,
      nextUid: state.nextUid
    };
  }

  function boardValueOf(m) {
    if (!m || m.health <= 0) return 0;
    var v = m.attack * 1.0 + m.health * 0.75;
    var kw = m.keywords || [];
    if (kw.indexOf('taunt') !== -1) v += 0.25;
    var effects = m.effects || [];
    for (var i = 0; i < effects.length; i++) {
      var ef = effects[i];
      if (ef.kind === 'spellCostReduction') v += 0.75;
      else if (ef.kind === 'onSpellCast' && ef.effect) {
        if (ef.effect.kind === 'draw') v += 1.2;
        else if (ef.effect.kind === 'buffSelfAttack') v += 0.4;
      } else if (ef.kind === 'deathrattle' && ef.effect && ef.effect.kind === 'draw') v += 0.6;
    }
    return v;
  }

  function handCardValue(c) {
    if (c.type === 'spell') {
      var sp = c.spell || {};
      if (sp.kind === 'damage') return sp.value * 1.0;
      if (sp.kind === 'heal') return sp.value * 0.75;
      if (sp.kind === 'draw') return sp.value * 1.5;
      if (sp.kind === 'aoeEnemyMinions') return sp.value * 2.0;
      return 0;
    }
    var v = (c.attack || 0) + 0.75 * (c.maxHealth || 0);
    var kw = c.keywords || [];
    if (kw.indexOf('charge') !== -1) v += 1.5;
    if (kw.indexOf('taunt') !== -1) v += 0.25;
    var effects = c.effects || [];
    for (var i = 0; i < effects.length; i++) {
      var ef = effects[i];
      if (ef.kind === 'battlecry' && ef.effect) {
        if (ef.effect.kind === 'draw') v += ef.effect.value * 1.5;
        else if (ef.effect.kind === 'shuffleCopy') v += 0.75;
      } else if (ef.kind === 'spellCostReduction') {
        v += 0.75;
      } else if (ef.kind === 'onSpellCast' && ef.effect) {
        if (ef.effect.kind === 'draw') v += 2.0;
        else if (ef.effect.kind === 'buffSelfAttack') v += 0.75;
      } else if (ef.kind === 'deathrattle' && ef.effect && ef.effect.kind === 'draw') {
        v += 1.0;
      }
    }
    return v;
  }

  /**
   * 局面评估：只看己方信息（己方英雄/手牌/场面 + 公开的敌方英雄/场面），
   * 不读取敌方手牌或牌库，避免隐藏信息作弊。
   */
  function evaluateState(state, side, style) {
    var opp = Engine.other(side);
    if (state.over) {
      if (state.winner === side) return 100000;
      if (state.winner === opp) return -100000;
      return 0;
    }
    var control = style === 'control';
    var ownHpW = control ? 1.0 : 0.5;
    var enemyHpW = control ? 0.65 : 0.9;
    var ownBoardW = control ? 0.95 : 1.0;
    var enemyBoardW = control ? 1.35 : 0.9;
    var handW = control ? 0.4 : 0.55;
    var s = state.heroes[side].hp * ownHpW - state.heroes[opp].hp * enemyHpW;
    var i;
    for (i = 0; i < state.boards[side].length; i++) s += boardValueOf(state.boards[side][i]) * ownBoardW;
    for (i = 0; i < state.boards[opp].length; i++) s -= boardValueOf(state.boards[opp][i]) * enemyBoardW;
    for (i = 0; i < state.hands[side].length; i++) s += handCardValue(state.hands[side][i]) * handW;
    return s;
  }

  // 把本回合剩余动作按基准贪心策略走完，返回回合结束时的局面评估。
  function rolloutTurnValue(state, side, style) {
    var sim = cloneStateForLookahead(state);
    var guard = 0;
    while (!sim.over && sim.active === side && guard++ < 60) {
      var next = chooseBestAction(sim, side, style);
      if (!next) break;
      var r = Engine.applyAction(sim, next);
      if (!r.ok) break;
    }
    return evaluateState(sim, side, style);
  }

  function chooseLookaheadAction(state, side, actions) {
    var style = side === 'A' ? 'aggro' : 'control';
    var candidates = actions.filter(function (a) { return a.type !== 'endTurn'; });
    if (!candidates.length) return null;
    var baseline = rolloutTurnValue(state, side, style);
    var best = null;
    for (var i = 0; i < candidates.length; i++) {
      var act = candidates[i];
      var sim = cloneStateForLookahead(state);
      var res = Engine.applyAction(sim, act);
      if (!res.ok) continue;
      var guard = 0;
      while (!sim.over && sim.active === side && guard++ < 20) {
        var next = chooseBestAction(sim, side, style);
        if (!next) break;
        var r2 = Engine.applyAction(sim, next);
        if (!r2.ok) break;
      }
      var sc = evaluateState(sim, side, style);
      if (!best || sc > best.score + 1e-9 || (Math.abs(sc - best.score) <= 1e-9 && tieKey(act) < tieKey(best.action))) {
        best = { action: act, score: sc };
      }
    }
    return (best && best.score >= baseline - 1e-9) ? best.action : null;
  }

  function tieKey(a) {
    return [
      a.type,
      a.handIndex === undefined ? '' : String(a.handIndex).padStart(3, '0'),
      a.attackerUid || '',
      a.target ? (a.target.kind + ':' + (a.target.uid || '')) : ''
    ].join('|');
  }

  function chooseBestAction(state, side, policy) {
    if (!state || state.over || side !== state.active) return null;
    var actions = Engine.getLegalActions(state, side);
    if (policy === 'random') {
      var pool = actions.filter(function (a) { return a.type !== 'endTurn'; });
      if (!pool.length) return null;
      return pool[state.rng.int(pool.length)];
    }
    if (policy === 'lookahead') {
      return chooseLookaheadAction(state, side, actions);
    }
    var enemy = state.heroes[Engine.other(side)];
    var lethal = facePotential(state, side) >= enemy.hp;
    var best = null;

    for (var i = 0; i < actions.length; i++) {
      var a = actions[i];
      if (a.type === 'endTurn') continue;
      var s = scoreAction(state, side, a, policy, lethal);
      if (!isFinite(s) || s <= 0) continue;
      if (!best || s > best.score + 1e-9 || (Math.abs(s - best.score) <= 1e-9 && tieKey(a) < tieKey(best.action))) {
        best = { action: a, score: s };
      }
    }
    return best ? best.action : null;
  }

  function takeTurn(state, side, policy) {
    var guard = 0;
    while (!state.over && guard++ < 60) {
      var action = chooseBestAction(state, side, policy);
      if (!action) break;
      var res = Engine.applyAction(state, action);
      if (!res.ok) break;
    }
    if (!state.over) Engine.applyAction(state, { type: 'endTurn', side: side });
  }

  var API = {
    WEIGHTS: WEIGHTS,
    COMBO_BONUS: COMBO_BONUS,
    chooseBestAction: chooseBestAction,
    scoreAction: scoreAction,
    takeTurn: takeTurn,
    facePotential: facePotential
  };

  CCG.AI = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
