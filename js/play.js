/*
 * play.js — 可视化试玩桌：玩家手动操作一方，AI 操作另一方；复用 engine / ai / data。
 */
(function () {
  'use strict';
  var CCG = window.CCG || {};
  var DATA = CCG.DATA, Engine = CCG.Engine, AI = CCG.AI, Sim = CCG.Sim;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    game: null,
    playerSide: 'A',
    counter: 0,
    pending: null,
    msg: '',
    seed: 0,
    baseSeed: 20261229
  };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function sideName(side) { return side === 'A' ? 'A 快攻' : 'B 控制 / 法术组合'; }
  function sideShort(side) { return side === 'A' ? 'A 快攻' : 'B 控制'; }
  function sideSpan(side) { return '<span class="side-' + (side === 'A' ? 'a' : 'b') + '">' + sideShort(side) + '</span>'; }
  function policyFor(side) { return side === 'A' ? 'aggro' : 'control'; }

  function artClassFor(def) {
    if (!def) return 'art-minion';
    if (def.type === 'spell') return 'art-spell';
    if (def.id === 'C05') return 'art-charge';
    if (def.id === 'C10' || def.id === 'C15') return 'art-taunt';
    if (def.id === 'C11' || def.id === 'C12' || def.id === 'C16' || def.id === 'C13') return 'art-engine';
    return 'art-minion';
  }

  /* ---------------- 日志格式化 ---------------- */
  function formatEvent(e) {
    var sA = function (side) { return sideSpan(side); };
    var cls = 'log-line', text = '';
    switch (e.type) {
      case 'turnStart':
        return '<div class="log-line log-turn">── 第 ' + Math.ceil(e.turn / 2) + ' 轮，' + sA(e.side) + '，能量 ' + e.energy + ' ──</div>';
      case 'playMinion':
        cls += ' log-play'; text = sA(e.side) + ' 打出 <b>' + esc(e.name) + '</b>（' + e.cost + ' 费）'; break;
      case 'castSpell':
        cls += ' log-play';
        var tgt = e.target === 'enemyHero' ? ' → 敌方英雄' : (e.target === 'enemyMinion' ? ' → 敌方随从' : '');
        text = sA(e.side) + ' 施放 <b>' + esc(e.name) + '</b>（实际 ' + e.cost + ' 费）' + tgt; break;
      case 'attackHero':
        cls += ' log-attack'; text = sA(e.side) + ' 的 <b>' + esc(e.attackerName) + '</b> 攻击英雄，造成 ' + e.damage + '（对方生命 ' + e.hp + '）'; break;
      case 'attackMinion':
        cls += ' log-attack'; text = sA(e.side) + ' 的 <b>' + esc(e.attackerName) + '</b> 攻击 ' + esc(e.targetName) + '：目标 −' + e.damageToTarget + '，己方 −' + e.damageToAttacker; break;
      case 'heroPower':
        cls += ' log-dmg'; text = sA(e.side) + ' 使用英雄技能，对敌方英雄造成 ' + e.damage + '（生命 ' + e.hp + '）'; break;
      case 'heal':
        cls += ' log-heal'; text = sA(e.side) + ' 的 ' + esc(e.card) + ' 恢复 ' + e.amount + ' 点（生命 ' + e.hp + '）'; break;
      case 'spellDamageHero':
        cls += ' log-dmg'; text = sA(e.side) + ' 的 ' + esc(e.card) + ' 对敌方英雄造成 ' + e.damage + '（生命 ' + e.hp + '）'; break;
      case 'spellDamageMinion':
        cls += ' log-dmg'; text = sA(e.side) + ' 的 ' + esc(e.card) + ' 对 ' + esc(e.targetName) + ' 造成 ' + e.damage; break;
      case 'flamestrike':
        cls += ' log-dmg'; text = sA(e.side) + ' 施放 <b>' + esc(e.card) + '</b>：命中 ' + e.hits + ' 个随从，击杀 ' + e.kills + ' 个'; break;
      case 'death':
        cls += ' log-death'; text = '随从死亡：' + esc(e.name); break;
      case 'spellTriggerDraw':
        cls += ' log-special'; text = sA(e.side) + ' 的 ' + esc(e.name) + ' 触发：抽 ' + e.amount + ' 张牌'; break;
      case 'spellTriggerAttack':
        cls += ' log-special'; text = sA(e.side) + ' 的 ' + esc(e.name) + ' 触发：攻击力 +1 → ' + e.attack; break;
      case 'battlecryDraw':
        cls += ' log-special'; text = sA(e.side) + ' 的 ' + esc(e.name) + ' 战吼：抽 ' + e.amount + ' 张牌'; break;
      case 'deathrattleDraw':
        cls += ' log-special'; text = sA(e.side) + ' 的 ' + esc(e.name) + ' 亡语：抽 ' + e.amount + ' 张牌'; break;
      case 'shuffleCopy':
        cls += ' log-special'; text = sA(e.side) + ' 的 ' + esc(e.sourceName) + ' 战吼：将 ' + esc(e.targetName) + ' 的复制洗入牌库'; break;
      case 'fatigue':
        cls += ' log-dmg'; text = sA(e.side) + ' 疲劳，受到 ' + e.damage + ' 点伤害（生命 ' + e.hp + '）'; break;
      case 'gameOver':
        cls += ' log-end';
        text = '对局结束：' + (e.winner === 'draw' ? '平局' : sA(e.winner) + ' 获胜'); break;
      default: return '';
    }
    return '<div class="' + cls + '">' + text + '</div>';
  }

  /* ---------------- 游戏驱动 ---------------- */
  function advanceAI() {
    var g = state.game;
    var guard = 0;
    while (g && !g.over && g.active !== state.playerSide && guard++ < 8) {
      AI.takeTurn(g, g.active, policyFor(g.active));
    }
  }

  function startGame(side) {
    if (side === 'A' || side === 'B') state.playerSide = side;
    state.pending = null;
    state.msg = '';
    var seed = (state.baseSeed + state.counter++) >>> 0;
    state.seed = seed;
    state.game = Engine.createGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, seed, 'A', { logging: true });
    if (state.game.active !== state.playerSide) advanceAI();
    render();
  }

  function executeAction(action) {
    var g = state.game;
    if (!g) return;
    var res = Engine.applyAction(g, action);
    if (!res.ok) {
      state.msg = '无法执行：' + res.reason;
      state.pending = null;
      render();
      return;
    }
    state.pending = null;
    state.msg = '';
    if (!g.over) advanceAI();
    render();
  }

  /* ---------------- 渲染 ---------------- */
  function heroInner(side, role) {
    var g = state.game;
    var h = g.heroes[side];
    var pct = Math.max(0, Math.min(1, h.hp / h.maxHp)) * 100;
    var avatar = side === 'A' ? '快' : '控';
    var pips = '';
    for (var i = 0; i < 10; i++) pips += '<span class="pip' + (i < h.energy ? ' filled' : '') + '"></span>';
    var roleLabel = role === 'enemyHero' ? '对手' : '你';
    return '<div class="hero-head">' +
        '<div class="hero-avatar av-' + side + '">' + avatar + '</div>' +
        '<div><span class="hero-role">' + roleLabel + '</span><h2 class="hero-title">' + sideName(side) + '</h2></div>' +
      '</div>' +
      '<div class="hp-wrap"><div class="hp-track"><div class="hp-fill" style="width:' + pct.toFixed(1) + '%"></div></div><span class="hp-text">' + Math.max(0, h.hp) + ' / ' + h.maxHp + '</span></div>' +
      '<div class="hero-meta">' +
        '<div class="meta-chip"><span>能量</span><b>' + h.energy + '</b></div>' +
        '<div class="meta-chip"><span>手牌</span><b>' + g.hands[side].length + '</b></div>' +
        '<div class="meta-chip"><span>牌库</span><b>' + g.decks[side].length + '</b></div>' +
      '</div>' +
      '<div class="energy-pips" title="能量 ' + h.energy + '">' + pips + '</div>';
  }

  function minionCardHtml(mn, side, role) {
    var def = DATA.CARD_BY_ID[mn.defId] || {};
    var isFriendly = role === 'friendlyMinion';
    var targetable = false;
    if (role === 'enemyMinion') targetable = hasTarget('enemyMinion', mn.uid);
    if (isFriendly && state.pending && state.pending.kind === 'play') targetable = hasTarget('friendlyMinion', mn.uid);
    var activeTurn = !state.game.over && state.game.active === state.playerSide;
    var canAttack = isFriendly && activeTurn && mn.canAttack && !mn.hasAttacked && mn.attack > 0;
    var selected = isFriendly && state.pending && state.pending.kind === 'attack' && state.pending.attackerUid === mn.uid;
    var cls = 'minion-card side-' + side;
    if (targetable) cls += ' targetable';
    if (canAttack) cls += ' can-attack';
    if (selected) cls += ' selected';
    var tags = '';
    if (mn.keywords.indexOf('taunt') !== -1) tags += '<span class="mc-tag taunt">嘲讽</span>';
    if (mn.keywords.indexOf('charge') !== -1) tags += '<span class="mc-tag charge">冲锋</span>';
    if ((mn.effects || []).some(function (e) { return e.kind === 'deathrattle'; })) tags += '<span class="mc-tag death">亡语</span>';
    var status = '';
    if (isFriendly) {
      if (mn.hasAttacked) status = '已攻击';
      else if (mn.canAttack) status = '可攻击';
      else status = '召唤失调';
    }
    return '<div class="' + cls + '" data-mrole="' + role + '" data-uid="' + mn.uid + '" title="' + esc(mn.name + '：' + (def.text || '')) + '">' +
      (tags ? '<div class="mc-tags">' + tags + '</div>' : '') +
      '<div class="mc-name">' + esc(mn.name) + '</div>' +
      '<div class="mc-art ' + artClassFor(def) + '"><span>' + esc(mn.name.slice(0, 1)) + '</span></div>' +
      '<div class="mc-stat atk">' + mn.attack + '</div>' +
      '<div class="mc-stat hp">' + mn.health + '</div>' +
      (status ? '<div class="mc-status">' + status + '</div>' : '') +
      '</div>';
  }

  function hasTarget(kind, uid) {
    var pending = state.pending;
    if (!pending) return false;
    for (var i = 0; i < pending.targets.length; i++) {
      var t = pending.targets[i].target;
      if (!t) continue;
      if (kind === 'enemyHero') {
        if (pending.kind === 'play' && t.kind === 'enemyHero') return true;
        if (pending.kind === 'attack' && t.kind === 'hero') return true;
      } else if (kind === 'enemyMinion') {
        if (pending.kind === 'play' && t.kind === 'enemyMinion' && t.uid === uid) return true;
        if (pending.kind === 'attack' && t.kind === 'minion' && t.uid === uid) return true;
      } else if (kind === 'friendlyMinion') {
        if (pending.kind === 'play' && t.kind === 'friendlyMinion' && t.uid === uid) return true;
      }
    }
    return false;
  }

  function render() {
    var g = state.game;
    if (!g) return;
    var me = state.playerSide, opp = Engine.other(me);
    var legal = Engine.getLegalActions(g, me);
    var pending = state.pending;
    var activeTurn = !g.over && g.active === me;

    // 英雄面板
    var enemyEl = $('enemy-hero');
    var playerEl = $('player-hero');
    enemyEl.className = 'hero-panel enemy side-' + opp + (hasTarget('enemyHero') ? ' targetable' : '');
    enemyEl.innerHTML = heroInner(opp, 'enemyHero');
    playerEl.className = 'hero-panel player side-' + me;
    playerEl.innerHTML = heroInner(me, 'playerHero');

    // 场面
    $('enemy-board').innerHTML = g.boards[opp].map(function (mn) { return minionCardHtml(mn, opp, 'enemyMinion'); }).join('') ||
      '<div class="board-empty">对手还没有随从</div>';
    $('player-board').innerHTML = g.boards[me].map(function (mn) { return minionCardHtml(mn, me, 'friendlyMinion'); }).join('') ||
      '<div class="board-empty">你的场面为空</div>';
    $('enemy-board-count').textContent = g.boards[opp].length + ' / 7';
    $('player-board-count').textContent = g.boards[me].length + ' / 7';

    // 手牌
    var handHtml = '';
    g.hands[me].forEach(function (c, idx) {
      var def = DATA.CARD_BY_ID[c.defId] || {};
      var playable = activeTurn && legal.some(function (a) { return a.type === 'playCard' && a.handIndex === idx; });
      var cost = c.type === 'spell' ? Engine.getSpellCost(g, me, c) : c.cost;
      var reduced = c.type === 'spell' && cost < c.cost;
      var selected = pending && pending.kind === 'play' && pending.handIndex === idx;
      var tags = [];
      if ((c.keywords || []).indexOf('taunt') !== -1) tags.push('嘲讽');
      if ((c.keywords || []).indexOf('charge') !== -1) tags.push('冲锋');
      var typeText = c.type === 'minion' ? (tags.length ? tags.join('，') : '随从') : '法术';
      var cls = 'pc-hand-card ' + (playable ? 'playable' : 'disabled') + (selected ? ' selected' : '');
      handHtml += '<button type="button" class="' + cls + '" data-mrole="handCard" data-hand-index="' + idx + '" title="' + esc(def.text || '') + '">' +
        '<span class="pc-cost' + (reduced ? ' reduced' : '') + '">' + cost + '</span>' +
        '<span class="pc-name">' + esc(c.name) + '</span>' +
        '<span class="pc-art ' + artClassFor(def) + '"><span class="pc-art-glyph">' + esc(c.name.slice(0, 1)) + '</span></span>' +
        '<span class="pc-type-row"><span>' + typeText + '</span><span>' + (reduced ? '原 ' + c.cost + ' 费' : '') + '</span></span>' +
        '<span class="pc-text">' + esc(def.text || '') + '</span>' +
        (c.type === 'minion' ? '<span class="pc-stats"><span class="pc-stat atk">' + c.attack + '</span><span class="pc-stat hp">' + c.health + '</span></span>' : '') +
        '</button>';
    });
    if (!g.hands[me].length) handHtml = '<div class="board-empty">手牌已空</div>';
    $('player-hand').innerHTML = handHtml;
    $('hand-count').textContent = g.hands[me].length;

    // 顶部状态
    var pill = $('turn-pill');
    if (g.over) {
      pill.textContent = '对局结束';
      pill.className = 'turn-pill over';
    } else if (activeTurn) {
      pill.textContent = '你的回合';
      pill.className = 'turn-pill';
    } else {
      pill.textContent = '对手回合';
      pill.className = 'turn-pill enemy';
    }
    $('round-label').textContent = '第 ' + Math.ceil(g.turn / 2) + ' 轮';
    $('seed-label').textContent = '种子 ' + state.seed;

    // 中央提示
    var banner = $('battle-banner');
    var hint = $('hand-hint');
    if (g.over) {
      var res = g.winner === me ? '🎉 你赢了！' : (g.winner === 'draw' ? '平局' : '你输了');
      banner.textContent = res + '，' + Sim.roundsOf(g) + ' 回合';
      banner.className = 'battle-banner over';
      hint.textContent = '点「新开一局」再来一局';
    } else if (pending) {
      banner.textContent = pending.kind === 'attack' ? '选择攻击目标' : '选择出牌目标';
      banner.className = 'battle-banner pending';
      hint.textContent = '点击高亮目标；点「取消选择」可放弃';
    } else {
      banner.textContent = '轮到你行动';
      banner.className = 'battle-banner';
      hint.textContent = '点击手牌出牌；点击可攻击的随从，再点敌方目标';
    }

    // 按钮
    var hpLegal = activeTurn && legal.some(function (a) { return a.type === 'heroPower'; });
    $('hero-power-btn').disabled = !hpLegal;
    $('end-turn-btn').disabled = !activeTurn;
    $('cancel-btn').classList.toggle('hidden', !pending);
    $('action-msg').textContent = state.msg || '';

    $('side-a-btn').classList.toggle('active', me === 'A');
    $('side-b-btn').classList.toggle('active', me === 'B');

    // 日志
    var logHtml = '';
    for (var i = 0; i < g.log.length; i++) logHtml += formatEvent(g.log[i]);
    var logEl = $('battle-log');
    logEl.innerHTML = logHtml || '<div class="log-line">（暂无日志）</div>';
    logEl.scrollTop = logEl.scrollHeight;
  }

  /* ---------------- 交互 ---------------- */
  function onLayoutClick(e) {
    var g = state.game;
    if (!g) return;
    var el = e.target && e.target.closest ? e.target.closest('[data-mrole]') : null;
    if (!el) return;
    var role = el.getAttribute('data-mrole');
    var me = state.playerSide;
    var legal = Engine.getLegalActions(g, me);

    if (role === 'handCard') {
      if (g.over || g.active !== me) return;
      var idx = parseInt(el.getAttribute('data-hand-index'), 10);
      var acts = legal.filter(function (a) { return a.type === 'playCard' && a.handIndex === idx; });
      if (!acts.length) { state.msg = '这张牌当前无法打出（费用不足、目标不合法或场面已满）'; render(); return; }
      if (acts.length === 1) { executeAction(acts[0]); return; }
      state.pending = { kind: 'play', handIndex: idx, targets: acts };
      state.msg = '请选择目标';
      render();
      return;
    }

    if (role === 'heroPower') {
      if (!legal.some(function (a) { return a.type === 'heroPower'; })) { state.msg = '能量不足或本回合已使用英雄技能'; render(); return; }
      executeAction({ type: 'heroPower', side: me });
      return;
    }

    if (role === 'endTurn') {
      if (g.over || g.active !== me) return;
      executeAction({ type: 'endTurn', side: me });
      return;
    }

    if (role === 'friendlyMinion') {
      var uid = el.getAttribute('data-uid');
      if (state.pending && state.pending.kind === 'play') {
        var pact = state.pending.targets.filter(function (a) { return a.target && a.target.kind === 'friendlyMinion' && a.target.uid === uid; })[0];
        if (pact) executeAction(pact); else { state.msg = '该随从不是合法目标'; render(); }
        return;
      }
      if (g.over || g.active !== me) return;
      var atks = legal.filter(function (a) { return a.type === 'attack' && a.attackerUid === uid; });
      if (state.pending && state.pending.kind === 'attack' && state.pending.attackerUid === uid) { state.pending = null; state.msg = ''; render(); return; }
      if (!atks.length) { state.msg = '这个随从本回合不能攻击'; render(); return; }
      state.pending = { kind: 'attack', attackerUid: uid, targets: atks };
      state.msg = '选择攻击目标';
      render();
      return;
    }

    if (role === 'enemyHero' || role === 'enemyMinion') {
      if (!state.pending || g.over || g.active !== me) return;
      var tuid = el.getAttribute('data-uid');
      var chosen = null;
      for (var i = 0; i < state.pending.targets.length; i++) {
        var a = state.pending.targets[i], t = a.target;
        if (role === 'enemyHero') {
          if (state.pending.kind === 'play' && t.kind === 'enemyHero') { chosen = a; break; }
          if (state.pending.kind === 'attack' && t.kind === 'hero') { chosen = a; break; }
        } else {
          if (state.pending.kind === 'play' && t.kind === 'enemyMinion' && t.uid === tuid) { chosen = a; break; }
          if (state.pending.kind === 'attack' && t.kind === 'minion' && t.uid === tuid) { chosen = a; break; }
        }
      }
      if (chosen) executeAction(chosen);
      else { state.msg = '该目标不合法（有嘲讽随从时不能攻击英雄或其他随从）'; render(); }
    }
  }

  function cancelPending() {
    if (!state.pending) return;
    state.pending = null;
    state.msg = '';
    render();
  }

  function init() {
    $('new-game-btn').addEventListener('click', function () { startGame(); });
    $('side-a-btn').addEventListener('click', function () { startGame('A'); });
    $('side-b-btn').addEventListener('click', function () { startGame('B'); });
    $('cancel-btn').addEventListener('click', cancelPending);
    document.querySelector('.play-layout').addEventListener('click', onLayoutClick);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') cancelPending(); });
    startGame('A');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
