/*
 * engine.js — 规则引擎（纯函数风格：所有函数都只操作传入的 state，不依赖 DOM）。
 *
 * 关键约定
 *  - state.turn：全局半回合计数（每开始一个玩家的回合 +1）；“回合数”按 ceil(turn / 2) 计。
 *  - state.sideTurns[side]：该玩家自己的第几个回合，决定其能量上限 min(sideTurns, 10)。
 *  - 牌库数组尾部为牌顶，draw 用 pop()。
 *  - 所有随机（洗牌、银行家洗入位置）都来自 state.rng。
 */
(function (global) {
  'use strict';
  var CCG = global.CCG || (global.CCG = {});
  var DATA = CCG.DATA;
  var RNG = CCG.RNG;
  var RULES = DATA.RULES;

  function other(side) { return side === 'A' ? 'B' : 'A'; }

  function makeStats() {
    return {
      energySpent: { A: 0, B: 0 },
      energyAvailable: { A: 0, B: 0 },
      cardsDrawn: { A: 0, B: 0 },
      cardsPlayed: { A: 0, B: 0 },
      spellsCast: { A: 0, B: 0 },
      minionsPlayed: { A: 0, B: 0 },
      heroPowerUses: { A: 0, B: 0 },
      fatigueDamage: { A: 0, B: 0 },
      heroDamageDealt: { A: 0, B: 0 },
      minionDamageDealt: { A: 0, B: 0 },
      healingDone: { A: 0, B: 0 },
      flamestrikeCasts: { A: 0, B: 0 },
      flamestrikeHits: { A: 0, B: 0 },
      flamestrikeKills: { A: 0, B: 0 },
      bankerCasts: { A: 0, B: 0 },
      maxCardsDrawnInTurn: { A: 0, B: 0 },
      maxCardsPlayedInTurn: { A: 0, B: 0 },
      playedDefs: { A: {}, B: {} }
    };
  }

  function emit(state, type, data) {
    if (!state.logging) return;
    var ev = { turn: state.turn, type: type };
    if (data) for (var k in data) if (Object.prototype.hasOwnProperty.call(data, k)) ev[k] = data[k];
    state.log.push(ev);
  }

  function createInstance(state, def, side) {
    return {
      uid: side + '-' + (++state.nextUid),
      defId: def.id,
      name: def.name,
      type: def.type,
      cost: def.cost,
      attack: def.attack || 0,
      health: def.type === 'minion' ? def.health : 0,
      maxHealth: def.type === 'minion' ? def.health : 0,
      keywords: (def.keywords || []).slice(),
      effects: def.effects || [],
      spell: def.spell || null,
      canAttack: false,
      hasAttacked: false,
      owner: side
    };
  }

  function buildDeck(state, deckList, side) {
    var out = [];
    for (var i = 0; i < deckList.length; i++) {
      var defId = deckList[i][0];
      var count = deckList[i][1];
      var def = state.defs[defId];
      if (!def) throw new Error('未知卡牌: ' + defId);
      for (var c = 0; c < count; c++) out.push(createInstance(state, def, side));
    }
    return out;
  }

  function dealOpening(state, side, n) {
    for (var i = 0; i < n && state.decks[side].length > 0; i++) {
      state.hands[side].push(state.decks[side].pop());
    }
  }

  /* ---------------- 抽牌 / 疲劳 ---------------- */

  function drawCards(state, side, n) {
    var st = state.stats;
    for (var i = 0; i < n && !state.over; i++) {
      st.cardsDrawn[side] += 1;
      state.turnDrawCount[side] += 1;
      if (state.turnDrawCount[side] > st.maxCardsDrawnInTurn[side]) {
        st.maxCardsDrawnInTurn[side] = state.turnDrawCount[side];
      }

      if (state.decks[side].length === 0) {
        state.fatigue[side] += 1;
        var dmg = state.fatigue[side];
        state.heroes[side].hp -= dmg;
        st.fatigueDamage[side] += dmg;
        emit(state, 'fatigue', { side: side, damage: dmg, hp: state.heroes[side].hp });
        checkWin(state);
      } else {
        var card = state.decks[side].pop();
        if (state.hands[side].length < RULES.HAND_LIMIT) {
          state.hands[side].push(card);
          emit(state, 'draw', { side: side, defId: card.defId, name: card.name });
        } else {
          emit(state, 'burn', { side: side, defId: card.defId, name: card.name });
        }
      }
    }
  }

  /* ---------------- 回合流程 ---------------- */

  function beginTurn(state) {
    if (state.over) return;
    state.turn += 1;
    var side = state.active;
    state.sideTurns[side] += 1;
    var hero = state.heroes[side];
    hero.energy = Math.min(state.sideTurns[side], RULES.MAX_ENERGY);
    // 后手补偿：后手玩家的第一个回合额外 +1 点临时能量（“硬币”）
    if (RULES.SECOND_PLAYER_COIN && side !== state.firstPlayer && state.sideTurns[side] === 1) {
      hero.energy += RULES.SECOND_PLAYER_COIN;
    }
    hero.heroPowerUsed = false;
    state.stats.energyAvailable[side] += hero.energy;
    state.turnDrawCount[side] = 0;
    state.turnPlayCount[side] = 0;

    // 随从解除召唤失调，可再次攻击
    var board = state.boards[side];
    for (var i = 0; i < board.length; i++) {
      board[i].canAttack = true;
      board[i].hasAttacked = false;
    }

    emit(state, 'turnStart', { side: side, energy: hero.energy });
    drawCards(state, side, 1);
  }

  function endTurnInternal(state) {
    if (state.over) return { ok: true };
    emit(state, 'turnEnd', { side: state.active });
    state.active = other(state.active);
    beginTurn(state);
    return { ok: true };
  }

  /* ---------------- 费用 ---------------- */

  function getSpellCost(state, side, card) {
    if (!card) return 0;
    if (card.type !== 'spell') return card.cost;
    var reduction = 0;
    var board = state.boards[side] || [];
    for (var i = 0; i < board.length; i++) {
      var effects = board[i].effects || [];
      for (var j = 0; j < effects.length; j++) {
        if (effects[j].kind === 'spellCostReduction') reduction += effects[j].value || 0;
      }
    }
    return Math.max(0, card.cost - reduction);
  }

  /* ---------------- 合法动作 ---------------- */

  function hasTaunt(state, side) {
    var board = state.boards[side];
    for (var i = 0; i < board.length; i++) {
      if (board[i].keywords.indexOf('taunt') !== -1) return true;
    }
    return false;
  }

  function findMinion(board, uid) {
    for (var i = 0; i < board.length; i++) if (board[i].uid === uid) return board[i];
    return null;
  }

  function cardNeedsFriendlyTarget(card) {
    var effects = card.effects || [];
    for (var i = 0; i < effects.length; i++) {
      var ef = effects[i];
      if (ef.kind === 'battlecry' && ef.effect && ef.effect.kind === 'shuffleCopy') return true;
    }
    return false;
  }

  function getLegalActions(state, side) {
    if (!state || state.over || side !== state.active) return [];
    var actions = [];
    var hero = state.heroes[side];
    var opp = other(side);
    var hand = state.hands[side];
    var i, m;

    // 1) 出牌
    for (i = 0; i < hand.length; i++) {
      var card = hand[i];
      if (card.type === 'spell') {
        var cost = getSpellCost(state, side, card);
        if (cost > hero.energy) continue;
        var sp = card.spell;
        if (sp.kind === 'damage') {
          actions.push({ type: 'playCard', side: side, handIndex: i, target: { kind: 'enemyHero' } });
          for (var j = 0; j < state.boards[opp].length; j++) {
            actions.push({ type: 'playCard', side: side, handIndex: i, target: { kind: 'enemyMinion', uid: state.boards[opp][j].uid } });
          }
        } else {
          actions.push({ type: 'playCard', side: side, handIndex: i, target: null });
        }
      } else if (card.type === 'minion') {
        if (card.cost > hero.energy) continue;
        if (state.boards[side].length >= RULES.BOARD_LIMIT) continue;
        if (cardNeedsFriendlyTarget(card)) {
          var targets = state.boards[side];
          if (targets.length > 0) {
            for (var t = 0; t < targets.length; t++) {
              actions.push({ type: 'playCard', side: side, handIndex: i, target: { kind: 'friendlyMinion', uid: targets[t].uid } });
            }
          } else {
            actions.push({ type: 'playCard', side: side, handIndex: i, target: null });
          }
        } else {
          actions.push({ type: 'playCard', side: side, handIndex: i, target: null });
        }
      }
    }

    // 2) 攻击
    var oppHasTaunt = hasTaunt(state, opp);
    for (i = 0; i < state.boards[side].length; i++) {
      m = state.boards[side][i];
      if (!m.canAttack || m.hasAttacked || m.attack <= 0) continue;
      if (oppHasTaunt) {
        for (var k = 0; k < state.boards[opp].length; k++) {
          if (state.boards[opp][k].keywords.indexOf('taunt') !== -1) {
            actions.push({ type: 'attack', side: side, attackerUid: m.uid, target: { kind: 'minion', uid: state.boards[opp][k].uid } });
          }
        }
      } else {
        actions.push({ type: 'attack', side: side, attackerUid: m.uid, target: { kind: 'hero' } });
        for (var q = 0; q < state.boards[opp].length; q++) {
          actions.push({ type: 'attack', side: side, attackerUid: m.uid, target: { kind: 'minion', uid: state.boards[opp][q].uid } });
        }
      }
    }

    // 3) 英雄技能
    if (hero.energy >= RULES.HERO_POWER_COST && !hero.heroPowerUsed) {
      actions.push({ type: 'heroPower', side: side });
    }

    // 4) 结束回合
    actions.push({ type: 'endTurn', side: side });
    return actions;
  }

  /* ---------------- 校验 ---------------- */

  function validateAction(state, action) {
    if (!action || typeof action !== 'object') return { ok: false, reason: '无效动作' };
    if (!state || state.over) return { ok: false, reason: '对局已结束' };
    if (action.side !== state.active) return { ok: false, reason: '不是当前行动方' };

    var side = action.side;
    var opp = other(side);
    var hero = state.heroes[side];

    if (action.type === 'endTurn') return { ok: true };

    if (action.type === 'heroPower') {
      if (hero.energy < RULES.HERO_POWER_COST) return { ok: false, reason: '能量不足' };
      if (hero.heroPowerUsed) return { ok: false, reason: '英雄技能本回合已使用' };
      return { ok: true };
    }

    if (action.type === 'playCard') {
      var hand = state.hands[side];
      if (typeof action.handIndex !== 'number' || action.handIndex < 0 || action.handIndex >= hand.length || Math.floor(action.handIndex) !== action.handIndex) {
        return { ok: false, reason: '手牌索引非法' };
      }
      var card = hand[action.handIndex];
      var cost = card.type === 'spell' ? getSpellCost(state, side, card) : card.cost;
      if (cost > hero.energy) return { ok: false, reason: '能量不足' };

      if (card.type === 'minion') {
        if (state.boards[side].length >= RULES.BOARD_LIMIT) return { ok: false, reason: '场面已满' };
        if (cardNeedsFriendlyTarget(card)) {
          var friendly = state.boards[side];
          if (friendly.length > 0) {
            if (!action.target || action.target.kind !== 'friendlyMinion' || !findMinion(friendly, action.target.uid)) {
              return { ok: false, reason: '需要选择一个友方随从作为战吼目标' };
            }
          } else if (action.target) {
            return { ok: false, reason: '没有合法的战吼目标' };
          }
        }
        return { ok: true };
      }

      if (card.type === 'spell') {
        var sp = card.spell;
        if (sp.kind === 'damage') {
          if (!action.target) return { ok: false, reason: '需要选择伤害目标' };
          if (action.target.kind === 'enemyHero') return { ok: true };
          if (action.target.kind === 'enemyMinion' && findMinion(state.boards[opp], action.target.uid)) return { ok: true };
          return { ok: false, reason: '伤害目标非法' };
        }
        return { ok: true };
      }
      return { ok: false, reason: '未知卡牌类型' };
    }

    if (action.type === 'attack') {
      var attacker = findMinion(state.boards[side], action.attackerUid);
      if (!attacker) return { ok: false, reason: '攻击者不在场面' };
      if (!attacker.canAttack || attacker.hasAttacked) return { ok: false, reason: '该随从本回合不能攻击' };
      if (attacker.attack <= 0) return { ok: false, reason: '攻击力不足' };
      if (!action.target) return { ok: false, reason: '缺少攻击目标' };

      var oppHasTaunt = hasTaunt(state, opp);
      if (action.target.kind === 'hero') {
        if (oppHasTaunt) return { ok: false, reason: '敌方有嘲讽随从' };
        return { ok: true };
      }
      if (action.target.kind === 'minion') {
        var target = findMinion(state.boards[opp], action.target.uid);
        if (!target) return { ok: false, reason: '目标不在敌方场面' };
        if (oppHasTaunt && target.keywords.indexOf('taunt') === -1) return { ok: false, reason: '必须先攻击嘲讽随从' };
        return { ok: true };
      }
      return { ok: false, reason: '攻击目标非法' };
    }

    return { ok: false, reason: '未知动作类型' };
  }

  /* ---------------- 结算 ---------------- */

  function checkDeaths(state) {
    var dead = [];
    ['A', 'B'].forEach(function (side) {
      var board = state.boards[side];
      var alive = [];
      for (var i = 0; i < board.length; i++) {
        if (board[i].health <= 0) {
          dead.push(board[i]);
          emit(state, 'death', { side: side, uid: board[i].uid, name: board[i].name });
        } else {
          alive.push(board[i]);
        }
      }
      state.boards[side] = alive;
    });
    // 亡语：随从死亡后触发（当前白名单：抽牌）
    for (var d = 0; d < dead.length && !state.over; d++) {
      var dm = dead[d];
      var effects = dm.effects || [];
      for (var e = 0; e < effects.length; e++) {
        var ef = effects[e];
        if (ef.kind === 'deathrattle' && ef.effect && ef.effect.kind === 'draw') {
          emit(state, 'deathrattleDraw', { side: dm.owner, uid: dm.uid, name: dm.name, amount: ef.effect.value });
          drawCards(state, dm.owner, ef.effect.value);
          if (state.over) break;
        }
      }
    }
    return dead;
  }

  function checkWin(state) {
    if (state.over) return;
    var a = state.heroes.A.hp;
    var b = state.heroes.B.hp;
    if (a <= 0 && b <= 0) { state.over = true; state.winner = 'draw'; }
    else if (a <= 0) { state.over = true; state.winner = 'B'; }
    else if (b <= 0) { state.over = true; state.winner = 'A'; }
    if (state.over) emit(state, 'gameOver', { winner: state.winner });
  }

  function resolveBattlecry(state, side, source, effect, target) {
    if (!effect) return;
    if (effect.kind === 'draw') {
      emit(state, 'battlecryDraw', { side: side, uid: source.uid, name: source.name, amount: effect.value });
      drawCards(state, side, effect.value);
      return;
    }
    if (effect.kind === 'shuffleCopy') {
      if (!target || target.kind !== 'friendlyMinion') return;
      var t = findMinion(state.boards[side], target.uid);
      if (!t || t.uid === source.uid) return;
      var def = state.defs[t.defId];
      if (!def) return;
      var copy = createInstance(state, def, side); // 卡面基础值，不保留临时加成
      var pos = state.rng.int(state.decks[side].length + 1);
      state.decks[side].splice(pos, 0, copy);
      state.stats.bankerCasts[side] += 1;
      emit(state, 'shuffleCopy', { side: side, sourceUid: source.uid, sourceName: source.name, targetName: t.name, cardName: copy.name });
    }
  }

  function applySpell(state, side, card, target) {
    var sp = card.spell;
    var opp = other(side);
    var st = state.stats;

    if (sp.kind === 'damage') {
      if (target.kind === 'enemyHero') {
        state.heroes[opp].hp -= sp.value;
        st.heroDamageDealt[side] += sp.value;
        emit(state, 'spellDamageHero', { side: side, card: card.name, damage: sp.value, hp: state.heroes[opp].hp });
      } else if (target.kind === 'enemyMinion') {
        var m = findMinion(state.boards[opp], target.uid);
        if (m) {
          m.health -= sp.value;
          st.minionDamageDealt[side] += sp.value;
          emit(state, 'spellDamageMinion', { side: side, card: card.name, targetUid: m.uid, targetName: m.name, damage: sp.value });
        }
      }
      return;
    }

    if (sp.kind === 'heal') {
      var hero = state.heroes[side];
      var actual = Math.max(0, Math.min(sp.value, hero.maxHp - hero.hp));
      hero.hp += actual;
      st.healingDone[side] += actual;
      emit(state, 'heal', { side: side, card: card.name, amount: actual, hp: hero.hp });
      return;
    }

    if (sp.kind === 'draw') {
      emit(state, 'spellDraw', { side: side, card: card.name, amount: sp.value });
      drawCards(state, side, sp.value);
      return;
    }

    if (sp.kind === 'aoeEnemyMinions') {
      var hits = 0, kills = 0;
      var board = state.boards[opp];
      for (var i = 0; i < board.length; i++) {
        hits++;
        if (board[i].health <= sp.value) kills++;
        board[i].health -= sp.value;
        st.minionDamageDealt[side] += sp.value;
      }
      st.flamestrikeCasts[side] += 1;
      st.flamestrikeHits[side] += hits;
      st.flamestrikeKills[side] += kills;
      emit(state, 'flamestrike', { side: side, card: card.name, hits: hits, kills: kills });
    }
  }

  function triggerOnSpellCast(state, side) {
    var snapshot = state.boards[side].slice();
    for (var i = 0; i < snapshot.length && !state.over; i++) {
      var m = snapshot[i];
      if (state.boards[side].indexOf(m) === -1) continue; // 在法术结算中已死亡
      var effects = m.effects || [];
      for (var j = 0; j < effects.length; j++) {
        var ef = effects[j];
        if (ef.kind !== 'onSpellCast' || !ef.effect) continue;
        if (ef.effect.kind === 'buffSelfAttack') {
          m.attack += ef.effect.value;
          emit(state, 'spellTriggerAttack', { side: side, uid: m.uid, name: m.name, attack: m.attack });
        } else if (ef.effect.kind === 'draw') {
          emit(state, 'spellTriggerDraw', { side: side, uid: m.uid, name: m.name, amount: ef.effect.value });
          drawCards(state, side, ef.effect.value);
          if (state.over) return;
        }
      }
    }
  }

  function playCardInternal(state, action) {
    var side = action.side;
    var hero = state.heroes[side];
    var card = state.hands[side][action.handIndex];
    var cost = card.type === 'spell' ? getSpellCost(state, side, card) : card.cost;
    var st = state.stats;

    hero.energy -= cost;
    st.energySpent[side] += cost;
    state.hands[side].splice(action.handIndex, 1);
    st.cardsPlayed[side] += 1;
    state.turnPlayCount[side] += 1;
    if (state.turnPlayCount[side] > st.maxCardsPlayedInTurn[side]) {
      st.maxCardsPlayedInTurn[side] = state.turnPlayCount[side];
    }
    st.playedDefs[side][card.defId] = (st.playedDefs[side][card.defId] || 0) + 1;

    if (card.type === 'minion') {
      var def = state.defs[card.defId];
      var m = createInstance(state, def, side);
      m.canAttack = m.keywords.indexOf('charge') !== -1;
      state.boards[side].push(m);
      st.minionsPlayed[side] += 1;
      emit(state, 'playMinion', { side: side, defId: m.defId, name: m.name, uid: m.uid, cost: cost });

      var effects = m.effects || [];
      for (var i = 0; i < effects.length; i++) {
        if (effects[i].kind === 'battlecry') {
          resolveBattlecry(state, side, m, effects[i].effect, action.target);
          if (state.over) return { ok: true };
        }
      }
      checkWin(state);
      return { ok: true };
    }

    // 法术
    st.spellsCast[side] += 1;
    emit(state, 'castSpell', {
      side: side, defId: card.defId, name: card.name, cost: cost,
      target: action.target ? action.target.kind : null,
      targetUid: action.target && action.target.uid ? action.target.uid : null
    });
    applySpell(state, side, card, action.target);
    checkDeaths(state);
    checkWin(state);
    if (!state.over) {
      triggerOnSpellCast(state, side);
      checkWin(state);
    }
    return { ok: true };
  }

  function attackInternal(state, action) {
    var side = action.side;
    var opp = other(side);
    var attacker = findMinion(state.boards[side], action.attackerUid);
    var st = state.stats;

    attacker.hasAttacked = true;

    if (action.target.kind === 'hero') {
      var dmg = attacker.attack;
      state.heroes[opp].hp -= dmg;
      st.heroDamageDealt[side] += dmg;
      emit(state, 'attackHero', { side: side, attackerUid: attacker.uid, attackerName: attacker.name, damage: dmg, hp: state.heroes[opp].hp });
    } else {
      var target = findMinion(state.boards[opp], action.target.uid);
      var dealt = attacker.attack;
      var taken = target.attack;
      target.health -= dealt;
      attacker.health -= taken;
      st.minionDamageDealt[side] += dealt;
      st.minionDamageDealt[opp] += taken;
      emit(state, 'attackMinion', {
        side: side,
        attackerUid: attacker.uid, attackerName: attacker.name,
        targetUid: target.uid, targetName: target.name,
        damageToTarget: dealt, damageToAttacker: taken
      });
    }

    checkDeaths(state);
    checkWin(state);
    return { ok: true };
  }

  function useHeroPowerInternal(state, action) {
    var side = action.side;
    var opp = other(side);
    var hero = state.heroes[side];
    hero.energy -= RULES.HERO_POWER_COST;
    hero.heroPowerUsed = true;
    state.stats.energySpent[side] += RULES.HERO_POWER_COST;
    state.stats.heroPowerUses[side] += 1;
    state.heroes[opp].hp -= RULES.HERO_POWER_DAMAGE;
    state.stats.heroDamageDealt[side] += RULES.HERO_POWER_DAMAGE;
    emit(state, 'heroPower', { side: side, damage: RULES.HERO_POWER_DAMAGE, hp: state.heroes[opp].hp });
    checkWin(state);
    return { ok: true };
  }

  function applyAction(state, action) {
    var v = validateAction(state, action);
    if (!v.ok) return v;
    if (action.type === 'playCard') return playCardInternal(state, action);
    if (action.type === 'attack') return attackInternal(state, action);
    if (action.type === 'heroPower') return useHeroPowerInternal(state, action);
    if (action.type === 'endTurn') return endTurnInternal(state);
    return { ok: false, reason: '未知动作类型' };
  }

  /* ---------------- 创建对局 ---------------- */

  function createGame(cardDefs, deckA, deckB, seed, firstPlayer, opts) {
    var defs = {};
    if (Array.isArray(cardDefs)) {
      cardDefs.forEach(function (c) { defs[c.id] = c; });
    } else {
      defs = cardDefs;
    }
    firstPlayer = firstPlayer === 'B' ? 'B' : 'A';
    if (seed === undefined || seed === null) seed = 20261213;
    seed = seed >>> 0;

    var state = {
      seed: seed,
      rng: RNG.create(seed),
      defs: defs,
      turn: 0,
      active: firstPlayer,
      firstPlayer: firstPlayer,
      over: false,
      winner: null,
      heroes: {
        A: { hp: RULES.HERO_HP, maxHp: RULES.HERO_HP, energy: 0, heroPowerUsed: false },
        B: { hp: RULES.HERO_HP, maxHp: RULES.HERO_HP, energy: 0, heroPowerUsed: false }
      },
      decks: { A: [], B: [] },
      hands: { A: [], B: [] },
      boards: { A: [], B: [] },
      fatigue: { A: 0, B: 0 },
      sideTurns: { A: 0, B: 0 },
      turnDrawCount: { A: 0, B: 0 },
      turnPlayCount: { A: 0, B: 0 },
      stats: makeStats(),
      log: [],
      logging: !!(opts && opts.logging),
      nextUid: 0
    };

    state.decks.A = buildDeck(state, deckA, 'A');
    state.rng.shuffle(state.decks.A);
    state.decks.B = buildDeck(state, deckB, 'B');
    state.rng.shuffle(state.decks.B);

    var first = firstPlayer;
    var second = other(first);
    dealOpening(state, first, RULES.OPENING_FIRST);
    dealOpening(state, second, RULES.OPENING_SECOND);
    beginTurn(state);
    return state;
  }

  var API = {
    createGame: createGame,
    getLegalActions: getLegalActions,
    validateAction: validateAction,
    applyAction: applyAction,
    getSpellCost: getSpellCost,
    other: other,
    hasTaunt: hasTaunt,
    drawCards: drawCards
  };

  CCG.Engine = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
