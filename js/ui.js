/*
 * ui.js — 页面交互与渲染。只负责读状态、画界面、发动作；规则和统计都在 engine/ai/sim/analysis。
 */
(function () {
  'use strict';
  var CCG = window.CCG || {};
  var DATA = CCG.DATA, RULES = DATA.RULES, Engine = CCG.Engine, AI = CCG.AI, Sim = CCG.Sim, Analysis = CCG.Analysis, Charts = CCG.Charts;
  var $ = function (id) { return document.getElementById(id); };

  var DEFAULT_CARDS = JSON.parse(JSON.stringify(DATA.CARDS));
  var DEFAULT_DECKS = JSON.parse(JSON.stringify(DATA.DECKS));

  var state = {
    seed: 20261229,
    n: 10000,
    res: null,
    replayOffset: 0,
    running: false,
    pendingRun: false,
    sensRunning: false,
    matrixRunning: false,
    tuneRunning: false,
    tuneResult: null,
    tuneMultiRunning: false,
    tuneMultiResult: null,
    tab: 'replay',
    manual: { game: null, playerSide: 'A', counter: 0, pending: null, msg: '', seed: 0 }
  };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function pct(x, d) { return (x * 100).toFixed(d === undefined ? 1 : d) + '%'; }
  function fmt(x, d) { return Number(x).toFixed(d === undefined ? 1 : d); }
  function sideName(side) { return side === 'A' ? 'A 快攻' : 'B 控制'; }
  function sideSpan(side) { return '<span class="side-' + (side === 'A' ? 'a' : 'b') + '">' + sideName(side) + '</span>'; }

  /* ---------------- 03 费用-价值曲线 ---------------- */
  function renderValue() {
    var fit = Analysis.baselineFit();
    var mins = Analysis.analyzeMinions();
    var spells = Analysis.analyzeSpells();

    var linePts = [];
    for (var x = 0; x <= 6.4; x += 0.2) linePts.push({ x: x, y: fit.a + fit.b * x });

    var shortNames = { C10: '持盾侍从', C11: '银行家', C12: '奥术学徒', C13: '魔力浮龙' };
    var scatter = mins.map(function (m) {
      var color = m.status === '正常' ? '#4cc9f0' : (m.status === '亏模' ? '#ff6b81' : '#f0b35a');
      var px = m.cost + (m.id === 'C12' ? 0.045 : 0);
      var p = {
        x: px, y: m.total, color: color, r: m.isBaseline ? 5 : 4.5,
        title: m.name + '：费用 ' + m.cost + '，身材 ' + m.attack + '/' + m.health +
          '，身材价值 ' + m.body.toFixed(2) + '，效果溢价 ' + m.premium.toFixed(2) +
          '，总价值 ' + m.total.toFixed(2) + '，曲线 ' + m.curve.toFixed(2) +
          '（' + (m.pct >= 0 ? '+' : '') + m.pct.toFixed(1) + '%）'
      };
      if (m.status === '亏模') {
        p.label = (shortNames[m.id] || m.name) + ' ' + m.pct.toFixed(0) + '%';
        p.labelColor = color;
        p.labelDx = 7;
        p.labelDy = (m.id === 'C13' || m.id === 'C12') ? 15 : -7;
      }
      return p;
    });

    Charts.drawXY($('value-chart'), {
      width: 760, height: 360,
      xDomain: [0, 6.4], yDomain: [0, 12],
      xLabel: '费用', yLabel: '价值（攻击 + 0.75×生命 + 效果溢价）',
      xFormat: function (v) { return v.toFixed(0); },
      yFormat: function (v) { return v.toFixed(0); },
      series: [{ name: '拟合线', color: '#f0b35a', width: 2.4, dash: '6 4', points: linePts }],
      scatter: scatter,
      legend: [
        { name: '拟合线 V=' + fit.a.toFixed(2) + '+' + fit.b.toFixed(2) + 'C（R²=' + fit.r2.toFixed(3) + '）', color: '#f0b35a', dash: '6 4' },
        { name: '正常', color: '#4cc9f0' },
        { name: '亏模（模型低估）', color: '#ff6b81' }
      ]
    });

    var under = mins.filter(function (m) { return m.status === '亏模'; });
    var normal = mins.filter(function (m) { return m.status === '正常'; });
    $('value-insight').innerHTML =
      '拟合线 <b>V = ' + fit.a.toFixed(3) + ' + ' + fit.b.toFixed(3) + ' × 费用</b>，R² = <b>' + fit.r2.toFixed(4) + '</b>。' +
      normal.length + '/' + mins.length + ' 张随从落在 ±15%；' + under.length + ' 张被标为“亏模”：' +
      under.map(function (m) { return m.name + '（' + m.pct.toFixed(0) + '%）'; }).join('、') +
      '。它们是控制方的低费功能 / 引擎牌——线性模型只看身材与初始溢价，低估了减费、施法触发、嘲讽与复制的实战价值；模拟里双方基本五五开，就是证据。';

    var html = '<thead><tr><th>卡牌</th><th class="num">费用</th><th class="num">攻/血</th><th>效果 / 关键词</th><th class="num">身材</th><th class="num">溢价</th><th class="num">总价值</th><th class="num">曲线</th><th class="num">偏差</th><th>判定</th></tr></thead><tbody>';
    mins.forEach(function (m) {
      var tagCls = m.status === '正常' ? 'ok' : (m.status === '亏模' ? 'bad' : 'warn');
      html += '<tr>' +
        '<td>' + esc(m.name) + '</td>' +
        '<td class="num">' + m.cost + '</td>' +
        '<td class="num">' + m.attack + '/' + m.health + '</td>' +
        '<td class="text-cell">' + esc(m.text) + '</td>' +
        '<td class="num">' + m.body.toFixed(2) + '</td>' +
        '<td class="num">' + (m.premium > 0 ? '+' + m.premium.toFixed(2) : '0') + '</td>' +
        '<td class="num">' + m.total.toFixed(2) + '</td>' +
        '<td class="num">' + m.curve.toFixed(2) + '</td>' +
        '<td class="num">' + (m.deviation >= 0 ? '+' : '') + m.deviation.toFixed(2) + '（' + (m.pct >= 0 ? '+' : '') + m.pct.toFixed(1) + '%）</td>' +
        '<td><span class="tag ' + tagCls + '">' + m.status + '</span></td>' +
        '</tr>';
    });
    html += '</tbody>';
    $('value-table').innerHTML = html;

    var shtml = '<thead><tr><th>法术</th><th class="num">费用</th><th>效果</th><th class="num">效果价值</th><th class="num">曲线</th><th class="num">差值</th><th>判定</th></tr></thead><tbody>';
    spells.forEach(function (s) {
      var tagCls = s.status === '正常' ? 'ok' : (s.status === '超模' ? 'warn' : 'info');
      shtml += '<tr>' +
        '<td>' + esc(s.name) + '</td>' +
        '<td class="num">' + s.cost + '</td>' +
        '<td class="text-cell">' + esc(s.text) + '</td>' +
        '<td class="num">' + (s.effectValue === null ? '—' : s.effectValue.toFixed(2)) + '</td>' +
        '<td class="num">' + s.curve.toFixed(2) + '</td>' +
        '<td class="num">' + (s.deviation === null ? '—' : (s.deviation >= 0 ? '+' : '') + s.deviation.toFixed(2) + '（' + s.pct.toFixed(1) + '%）') + '</td>' +
        '<td><span class="tag ' + tagCls + '">' + s.status + '</span></td>' +
        '</tr>';
    });
    shtml += '</tbody>';
    $('spell-table').innerHTML = shtml;
    var fold = $('spell-table').parentNode.parentNode;
    var oldHint = fold.querySelector('.spell-note');
    if (oldHint) oldHint.parentNode.removeChild(oldHint);
    var hint = document.createElement('p');
    hint.className = 'hint spell-note';
    hint.textContent = '法术不站场，差值不是简单的亏模，而是“节奏 / 即时性 vs 价值”的交换；烈焰风暴为 AOE，不套用单卡线性模型。';
    fold.appendChild(hint);
  }

  /* ---------------- 04 手牌概率 ---------------- */
  function renderProbability() {
    var N = RULES.DECK_SIZE;
    var defs = [
      { k: 1, name: '放 1 张', color: '#7f8ca3' },
      { k: 2, name: '放 2 张', color: '#f0b35a' },
      { k: 3, name: '放 3 张', color: '#4cc9f0' }
    ];
    var series = defs.map(function (d) {
      return {
        name: d.name, color: d.color, width: 2.4,
        points: Analysis.probabilityCurve(N, d.k, 3, N).map(function (p) { return { x: p.x, y: p.y * 100 }; })
      };
    });
    Charts.drawXY($('prob-chart'), {
      width: 720, height: 360,
      xDomain: [3, N], yDomain: [0, 100], yTickCount: 4,
      xLabel: '已抽牌数 n（起手 3 + 回合数，先手口径）',
      yLabel: '至少抽到 1 张的概率',
      yFormat: function (v) { return v.toFixed(0) + '%'; },
      series: series,
      markers: [{ x: 8, label: '第 5 回合 n=8' }],
      legend: defs.map(function (d) { return { name: d.name, color: d.color }; })
    });

    var rows = Analysis.probabilityTable(N);
    var thtml = '<thead><tr><th>时点（先手）</th><th class="num">抽牌数 n</th><th class="num">放 1 张</th><th class="num">放 2 张</th><th class="num">放 3 张</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      thtml += '<tr><td>' + r.label + '</td><td class="num">' + r.n + '</td>' +
        '<td class="num">' + (r.K1 * 100).toFixed(1) + '%</td>' +
        '<td class="num"><b style="color:#f0b35a">' + (r.K2 * 100).toFixed(1) + '%</b></td>' +
        '<td class="num">' + (r.K3 * 100).toFixed(1) + '%</td></tr>';
    });
    thtml += '</tbody>';
    $('prob-table').innerHTML = thtml;

    var p2_6 = Analysis.hypergeometricAtLeastOne(N, 2, 6);
    var p2_8 = Analysis.hypergeometricAtLeastOne(N, 2, 8);
    var p1_8 = Analysis.hypergeometricAtLeastOne(N, 1, 8);
    var p1_12 = Analysis.hypergeometricAtLeastOne(N, 1, 12);
    $('prob-insight').innerHTML =
      'N=20：放 2 张的关键牌第 3 回合上手率 <b>' + pct(p2_6) + '</b>、第 5 回合 <b>' + pct(p2_8) + '</b>；' +
      '只放 1 张的核心牌（拍卖师）第 5 回合仅 <b>' + pct(p1_8) + '</b>，若两张奥术智慧多抽 4 张（n=12）可到 <b>' + pct(p1_12) + '</b>——这就是抽牌 / 洗入牌库的价值。' +
      '后手起手 5 张，同样的回合数比先手多看 2 张。';
  }

  /* ---------------- 05 卡组 ---------------- */
  function renderDecks(res) {
    var host = $('decks');
    var html = '';
    ['A', 'B'].forEach(function (side) {
      var deck = DATA.DECKS[side];
      var st = Analysis.deckCostStats(deck.cards);
      var maxCount = 1;
      Object.keys(st.dist).forEach(function (k) { if (st.dist[k] > maxCount) maxCount = st.dist[k]; });
      var bars = '';
      for (var c = 1; c <= 6; c++) {
        var cnt = st.dist[c] || 0;
        var w = cnt ? Math.max(4, cnt / maxCount * 100) : 0;
        bars += '<div class="cost-row"><span>' + c + ' 费</span><div class="cost-track"><div class="cost-fill" style="width:' + w.toFixed(1) + '%"></div></div><span class="cost-val">' + cnt + '</span></div>';
      }
      var distText = Object.keys(st.dist).sort(function (a, b) { return a - b; }).map(function (k) { return k + '费' + st.dist[k]; }).join('，');
      var rows = '';
      deck.cards.forEach(function (pair) {
        var defId = pair[0], qty = pair[1];
        var def = DATA.CARD_BY_ID[defId];
        var statsText = def.type === 'minion' ? def.attack + '/' + def.health : '法术';
        var rate = res ? ((res.gamesWithDef[side][defId] || 0) / res.n * 100).toFixed(1) + '%' : '—';
        rows += '<div class="dc-row">' +
          '<span class="dc-count-wrap"><button type="button" class="dc-btn" data-deck-dec="' + side + '" data-def="' + defId + '" title="减少 1 张">−</button><span class="dc-count">×' + qty + '</span><button type="button" class="dc-btn" data-deck-inc="' + side + '" data-def="' + defId + '" title="增加 1 张">＋</button></span>' +
          '<span class="dc-name">' + esc(def.name) + '</span>' +
          '<span class="dc-cost">' + def.cost + ' 费</span>' +
          '<span class="dc-stats">' + statsText + '</span>' +
          '<span class="dc-text" title="' + esc(def.text) + '">' + esc(def.text) + '</span>' +
          '<span class="dc-rate" title="至少打出 1 张的局数占比">出场 ' + rate + '</span>' +
          '</div>';
      });
      var options = '<option value="">添加卡牌…</option>';
      DATA.CARDS.forEach(function (c) {
        var cur = 0;
        deck.cards.forEach(function (p) { if (p[0] === c.id) cur = p[1]; });
        options += '<option value="' + c.id + '">' + esc(c.name) + '（' + c.cost + '费' + (c.type === 'minion' ? ' ' + c.attack + '/' + c.health : ' 法术') + '）' + (cur ? ' 现有×' + cur : '') + '</option>';
      });
      html += '<div class="deck-card" data-side="' + side + '">' +
        '<div class="deck-head"><h3><i class="dot dot-' + side.toLowerCase() + '"></i>卡组 ' + side + '：' + esc(deck.name) + '</h3><span class="pill' + (st.count === 20 ? '' : ' warn') + '">' + st.count + ' 张' + (st.count === 20 ? '' : ' ⚠') + '</span></div>' +
        '<div class="deck-meta">' +
          '<div><span>总费用</span><b>' + st.totalCost + '</b></div>' +
          '<div><span>平均费用</span><b>' + st.avgCost.toFixed(2) + '</b></div>' +
          '<div><span>费用分布</span><b style="font-size:12px">' + distText + '</b></div>' +
        '</div>' +
        '<div class="cost-bars">' + bars + '</div>' +
        '<div class="deck-cards">' + rows + '</div>' +
        '<div class="deck-add-row"><select class="deck-add-select" data-deck-add-select="' + side + '">' + options + '</select><button type="button" class="deck-add-btn" data-deck-add="' + side + '">添加</button></div>' +
        '</div>';
    });
    host.innerHTML = html;
  }

  /* ---------------- v0.2 卡表 / 卡组编辑与导出 ---------------- */
  function deckTotal(side) {
    var t = 0;
    DATA.DECKS[side].cards.forEach(function (p) { t += p[1]; });
    return t;
  }
  function decksValid() { return deckTotal('A') === 20 && deckTotal('B') === 20; }

  function refreshEditStatus(msg, kind) {
    var el = $('edit-status');
    if (!el) return;
    if (msg) { el.textContent = msg; el.className = 'status' + (kind ? ' ' + kind : ''); return; }
    var a = deckTotal('A'), b = deckTotal('B');
    if (a === 20 && b === 20) {
      el.textContent = '当前：A ' + a + '/20，B ' + b + '/20，卡表 ' + DATA.CARDS.length + ' 张，修改后自动重新模拟';
      el.className = 'status ok';
    } else {
      el.textContent = '当前：A ' + a + '/20，B ' + b + '/20 —— 两套卡组都必须正好 20 张才能模拟。';
      el.className = 'status warn';
    }
  }

  var editTimer = null;
  function scheduleSimulationAfterEdit() {
    if (editTimer) clearTimeout(editTimer);
    editTimer = setTimeout(function () {
      editTimer = null;
      if (decksValid()) runSimulation();
    }, 450);
  }

  function adjustDeck(side, defId, delta) {
    var deck = DATA.DECKS[side].cards;
    var entry = null, i;
    for (i = 0; i < deck.length; i++) if (deck[i][0] === defId) entry = deck[i];
    if (delta > 0) {
      if (deckTotal(side) >= 20) { refreshEditStatus('卡组 ' + side + ' 已满 20 张，请先减少一张再添加。', 'warn'); return; }
      if (entry && entry[1] >= 3) { refreshEditStatus('每张卡最多带 3 张（' + DATA.CARD_BY_ID[defId].name + '）。', 'warn'); return; }
      if (entry) entry[1] += 1; else deck.push([defId, 1]);
    } else {
      if (!entry || entry[1] <= 0) return;
      entry[1] -= 1;
      if (entry[1] <= 0) deck.splice(deck.indexOf(entry), 1);
    }
    renderDecks(state.res);
    refreshTuneCardOptions(true);
    refreshEditStatus();
    scheduleSimulationAfterEdit();
  }

  function onDeckClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    if (btn.hasAttribute('data-deck-add')) {
      var side = btn.getAttribute('data-deck-add');
      var sel = $('decks').querySelector('select[data-deck-add-select="' + side + '"]');
      if (!sel || !sel.value) { refreshEditStatus('请先在下拉框里选择要添加的卡牌。', 'warn'); return; }
      adjustDeck(side, sel.value, 1);
      return;
    }
    if (btn.hasAttribute('data-deck-inc')) adjustDeck(btn.getAttribute('data-deck-inc'), btn.getAttribute('data-def'), 1);
    else if (btn.hasAttribute('data-deck-dec')) adjustDeck(btn.getAttribute('data-deck-dec'), btn.getAttribute('data-def'), -1);
  }

  function renderCardEditor() {
    var html = '<thead><tr><th>卡牌</th><th>类型</th><th class="num">费用</th><th class="num">攻击</th><th class="num">生命</th><th class="num">法术效果值</th><th>说明 / 关键词</th></tr></thead><tbody>';
    DATA.CARDS.forEach(function (def) {
      var type = def.type === 'minion' ? ('随从' + ((def.keywords || []).length ? '，' + def.keywords.map(function (k) { return k === 'taunt' ? '嘲讽' : (k === 'charge' ? '冲锋' : k); }).join(' ') : '')) : '法术';
      var attackCell = def.type === 'minion' ? '<input type="number" min="0" max="20" step="1" value="' + def.attack + '" data-edit-card="' + def.id + '" data-edit-field="attack">' : '—';
      var healthCell = def.type === 'minion' ? '<input type="number" min="1" max="30" step="1" value="' + def.health + '" data-edit-card="' + def.id + '" data-edit-field="health">' : '—';
      var effectCell = def.type === 'spell' && def.spell && typeof def.spell.value === 'number' ? '<input type="number" min="0" max="15" step="1" value="' + def.spell.value + '" data-edit-card="' + def.id + '" data-edit-field="spellValue">' : '—';
      html += '<tr>' +
        '<td>' + esc(def.name) + '</td>' +
        '<td>' + type + '</td>' +
        '<td class="num"><input type="number" min="0" max="10" step="1" value="' + def.cost + '" data-edit-card="' + def.id + '" data-edit-field="cost"></td>' +
        '<td class="num">' + attackCell + '</td>' +
        '<td class="num">' + healthCell + '</td>' +
        '<td class="num">' + effectCell + '</td>' +
        '<td class="text-cell">' + esc(def.text || '') + '</td>' +
        '</tr>';
    });
    html += '</tbody>';
    $('card-editor').innerHTML = html;
  }

  function onCardEdit(e) {
    var inp = e.target;
    if (!inp || inp.tagName !== 'INPUT') return;
    var id = inp.getAttribute('data-edit-card'), field = inp.getAttribute('data-edit-field');
    if (!id || !field) return;
    var def = DATA.CARD_BY_ID[id];
    if (!def) return;
    var v = parseInt(inp.value, 10);
    if (isNaN(v)) return;
    var min = 0, max = 30;
    if (field === 'cost') { min = 0; max = 10; }
    else if (field === 'attack') { min = 0; max = 20; }
    else if (field === 'health') { min = 1; max = 30; }
    else if (field === 'spellValue') { min = 0; max = 15; }
    v = Math.max(min, Math.min(max, v));
    if (String(v) !== inp.value) inp.value = v;
    if (field === 'cost') def.cost = v;
    else if (field === 'attack') def.attack = v;
    else if (field === 'health') def.health = v;
    else if (field === 'spellValue' && def.spell) def.spell.value = v;
    renderValue();
    renderDecks(state.res);
    refreshEditStatus();
    scheduleSimulationAfterEdit();
  }

  function resetDefaults() {
    DATA.CARDS.forEach(function (def) {
      var snap = null;
      for (var i = 0; i < DEFAULT_CARDS.length; i++) if (DEFAULT_CARDS[i].id === def.id) snap = DEFAULT_CARDS[i];
      if (!snap) return;
      Object.keys(def).forEach(function (k) { delete def[k]; });
      Object.assign(def, JSON.parse(JSON.stringify(snap)));
    });
    ['A', 'B'].forEach(function (side) {
      DATA.DECKS[side].cards = JSON.parse(JSON.stringify(DEFAULT_DECKS[side].cards));
    });
    renderCardEditor();
    renderValue();
    renderDecks(state.res);
    refreshTuneCardOptions(true);
    refreshEditStatus('已恢复默认卡表与卡组。', 'ok');
    scheduleSimulationAfterEdit();
  }

  function downloadFile(name, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1000);
  }

  function exportJson() {
    if (!state.res) { $('sim-status').textContent = '还没有模拟结果，先运行模拟。'; return; }
    var res = state.res;
    var out = {
      exportedAt: new Date().toISOString(),
      seed: res.baseSeed, n: res.n, policies: res.policies,
      result: {
        winRateA: res.winRateA, winRateB: res.winRateB, drawRate: res.drawRate,
        firstPlayerWinRate: res.firstPlayerWinRate,
        aFirstWinRate: res.aFirstWinRate, aSecondWinRate: res.aSecondWinRate,
        avgRounds: res.avgRounds, p10Rounds: res.p10Rounds, p50Rounds: res.p50Rounds, p90Rounds: res.p90Rounds,
        minRounds: res.minRounds, maxRounds: res.maxRounds,
        energyUtilization: res.energyUtilization, totals: res.totals,
        gamesWithDef: res.gamesWithDef, maxCardsDrawnInTurn: res.maxCardsDrawnInTurn,
        maxCardsPlayedInTurn: res.maxCardsPlayedInTurn, gamesWithFatigue: res.gamesWithFatigue,
        gamesWithBanker: res.gamesWithBanker
      },
      cards: DATA.CARDS,
      decks: { A: DATA.DECKS.A.cards, B: DATA.DECKS.B.cards },
      analysis: {
        fit: Analysis.baselineFit(),
        minions: Analysis.analyzeMinions(),
        spells: Analysis.analyzeSpells(),
        deckCost: { A: Analysis.deckCostStats(DATA.DECKS.A.cards), B: Analysis.deckCostStats(DATA.DECKS.B.cards) }
      }
    };
    downloadFile('ccg-result-' + res.baseSeed + '.json', JSON.stringify(out, null, 2), 'application/json;charset=utf-8');
    $('sim-status').textContent = '已导出结果 JSON（种子 ' + res.baseSeed + '）';
  }

  function exportMarkdown() {
    if (!state.res) { $('sim-status').textContent = '还没有模拟结果，先运行模拟。'; return; }
    var res = state.res;
    var fit = Analysis.baselineFit();
    var mins = Analysis.analyzeMinions();
    var under = mins.filter(function (m) { return m.status === '亏模'; });
    var spent = res.totals.energySpent.A + res.totals.energySpent.B;
    var avail = res.totals.energyAvailable.A + res.totals.energyAvailable.B;
    var lines = [];
    lines.push('# 卡牌数值沙盒实验报告');
    lines.push('');
    lines.push('- 种子：' + res.baseSeed);
    lines.push('- 对局数：' + res.n + '（A/B 轮流先手）');
    lines.push('- 策略：A=' + res.policies.A + '，B=' + res.policies.B);
    lines.push('- 卡表：' + DATA.CARDS.length + ' 张；卡组 A ' + deckTotal('A') + ' 张 / 卡组 B ' + deckTotal('B') + ' 张');
    lines.push('');
    lines.push('## 核心结果');
    lines.push('');
    lines.push('| 指标 | 数值 |');
    lines.push('| --- | --- |');
    lines.push('| A 快攻胜率 | ' + pct(res.winRateA, 2) + ' |');
    lines.push('| B 控制胜率 | ' + pct(res.winRateB, 2) + ' |');
    lines.push('| 先手胜率 | ' + pct(res.firstPlayerWinRate, 2) + ' |');
    lines.push('| A 先手 / A 后手 | ' + pct(res.aFirstWinRate, 2) + ' / ' + pct(res.aSecondWinRate, 2) + ' |');
    lines.push('| 平均回合 | ' + res.avgRounds.toFixed(2) + '（P10/P50/P90 = ' + res.p10Rounds + '/' + res.p50Rounds + '/' + res.p90Rounds + '） |');
    lines.push('| 能量利用率 | 总体 ' + pct(avail ? spent / avail : 0, 1) + '（A ' + pct(res.energyUtilization.A, 1) + ' / B ' + pct(res.energyUtilization.B, 1) + '） |');
    lines.push('| 平均每局抽牌 A / B | ' + (res.totals.cardsDrawn.A / res.n).toFixed(2) + ' / ' + (res.totals.cardsDrawn.B / res.n).toFixed(2) + ' |');
    lines.push('| 平均每局出牌 A / B | ' + (res.totals.cardsPlayed.A / res.n).toFixed(2) + ' / ' + (res.totals.cardsPlayed.B / res.n).toFixed(2) + ' |');
    lines.push('');
    lines.push('## 卡表与卡组');
    lines.push('');
    ['A', 'B'].forEach(function (side) {
      var cs = DATA.DECKS[side].cards.map(function (p) { return DATA.CARD_BY_ID[p[0]].name + '×' + p[1]; }).join('、');
      lines.push('- 卡组 ' + side + '（' + DATA.DECKS[side].name + '）：' + cs);
    });
    lines.push('');
    lines.push('## 费用-价值拟合');
    lines.push('');
    lines.push('- V ≈ ' + fit.a.toFixed(3) + ' + ' + fit.b.toFixed(3) + ' × 费用，R² = ' + fit.r2.toFixed(4));
    lines.push('- 亏模提示：' + (under.length ? under.map(function (m) { return m.name + ' ' + m.pct.toFixed(1) + '%'; }).join('、') : '无'));
    lines.push('');
    lines.push('## 说明');
    lines.push('');
    lines.push('胜率代表“这套确定性 AI 之间的对局”，不是人类对局；固定种子可复现。');
    lines.push('');
    downloadFile('ccg-report-' + res.baseSeed + '.md', lines.join('\n'), 'text/markdown;charset=utf-8');
    $('sim-status').textContent = '已导出 Markdown 报告（种子 ' + res.baseSeed + '）';
  }

  /* ---------------- 01 模拟结果 ---------------- */
  function setEmState(el, ok) { el.className = ok ? 'ok' : 'warn'; }

  function renderSimulation(res) {
    $('win-a').textContent = pct(res.winRateA, 2);
    $('win-b').textContent = pct(res.winRateB, 2);
    $('win-bar-a').style.width = (res.winRateA * 100).toFixed(2) + '%';
    $('win-bar-b').style.width = (res.winRateB * 100).toFixed(2) + '%';

    var winOk = res.winRateA >= 0.45 && res.winRateA <= 0.55 && res.winRateB >= 0.45 && res.winRateB <= 0.55 && res.draws === 0;
    var vw = $('verdict-win');
    vw.className = 'verdict ' + (winOk ? 'ok' : 'warn');
    vw.textContent = winOk ? '✓ 双方均落在 45–55% 目标区间' : '⚠ 偏离 45–55% 目标区间（平局 ' + res.draws + ' 场）';

    $('first-rate').textContent = pct(res.firstPlayerWinRate, 2);
    var firstOk = res.firstPlayerWinRate <= 0.55;
    $('verdict-first').textContent = firstOk ? '✓ ≤ 55%' : '⚠ > 55%';
    setEmState($('verdict-first'), firstOk);

    $('avg-rounds').textContent = fmt(res.avgRounds, 2);
    var roundsOk = res.avgRounds >= 6 && res.avgRounds <= 10;
    $('verdict-rounds').textContent = roundsOk ? '✓ 落在 6–10' : '⚠ 超出 6–10';
    setEmState($('verdict-rounds'), roundsOk);

    var spent = res.totals.energySpent.A + res.totals.energySpent.B;
    var avail = res.totals.energyAvailable.A + res.totals.energyAvailable.B;
    var util = avail ? spent / avail : 0;
    $('energy-util').textContent = pct(util, 1);
    $('energy-detail').textContent = 'A ' + pct(res.energyUtilization.A, 1) + '，B ' + pct(res.energyUtilization.B, 1);
    var utilOk = util >= 0.75;
    $('energy-util').parentNode.querySelector('em').className = utilOk ? 'ok' : 'warn';
    $('energy-detail').className = utilOk ? 'ok' : 'warn';

    $('sample-count').textContent = res.n.toLocaleString('en-US') + ' 场';
    $('sample-seed').textContent = '种子 ' + res.baseSeed + '，轮流先手';

    $('hero-a').textContent = pct(res.winRateA, 1);
    $('hero-b').textContent = pct(res.winRateB, 1);
    $('hero-first').textContent = pct(res.firstPlayerWinRate, 1);
    $('hero-rounds').textContent = fmt(res.avgRounds, 2);
    $('hero-n').textContent = res.n.toLocaleString('en-US');

    $('seat-stats').innerHTML =
      '<div class="mini-row"><span>A 先手（' + res.aFirstGames.toLocaleString('en-US') + ' 局）</span><b class="gold">' + pct(res.aFirstWinRate, 2) + '</b></div>' +
      '<div class="mini-row"><span>A 后手（' + res.aSecondGames.toLocaleString('en-US') + ' 局）</span><b class="gold">' + pct(res.aSecondWinRate, 2) + '</b></div>' +
      '<div class="mini-row"><span>总体先手胜率</span><b>' + pct(res.firstPlayerWinRate, 2) + '</b></div>' +
      '<div class="mini-row"><span>回合 P10 / P50 / P90</span><b>' + res.p10Rounds + ' / ' + res.p50Rounds + ' / ' + res.p90Rounds + '</b></div>' +
      '<div class="mini-row"><span>最短 / 最长</span><b>' + res.minRounds + ' / ' + res.maxRounds + ' 回合</b></div>';

    var fsCasts = res.totals.flamestrikeCasts.B;
    var fsHits = fsCasts ? (res.totals.flamestrikeHits.B / fsCasts).toFixed(2) : '0';
    var fsKills = fsCasts ? (res.totals.flamestrikeKills.B / fsCasts).toFixed(2) : '0';
    $('sim-extra').innerHTML =
      '<div class="mini-row"><span>平均每局抽牌 A / B</span><b>' + (res.totals.cardsDrawn.A / res.n).toFixed(2) + ' / ' + (res.totals.cardsDrawn.B / res.n).toFixed(2) + '</b></div>' +
      '<div class="mini-row"><span>平均每局出牌 A / B</span><b>' + (res.totals.cardsPlayed.A / res.n).toFixed(2) + ' / ' + (res.totals.cardsPlayed.B / res.n).toFixed(2) + '</b></div>' +
      '<div class="mini-row"><span>英雄技能 / 局 A / B</span><b>' + (res.totals.heroPowerUses.A / res.n).toFixed(2) + ' / ' + (res.totals.heroPowerUses.B / res.n).toFixed(2) + '</b></div>' +
      '<div class="mini-row"><span>治疗量 / 局 B</span><b>' + (res.totals.healingDone.B / res.n).toFixed(2) + '</b></div>' +
      '<div class="mini-row"><span>烈焰风暴：命中 / 击杀（每次）</span><b>' + fsHits + ' / ' + fsKills + '</b></div>' +
      '<div class="mini-row"><span>银行家触发 / 疲劳对局</span><b>' + pct(res.gamesWithBanker / res.n, 1) + ' / ' + pct(res.gamesWithFatigue / res.n, 1) + '</b></div>' +
      '<div class="mini-row"><span>单回合最高抽牌 B / 最高出牌 B</span><b>' + res.maxCardsDrawnInTurn.B + ' / ' + res.maxCardsPlayedInTurn.B + '</b></div>';

    Charts.histogramChart($('rounds-hist'), res.rounds, {
      bins: 12, color: '#4cc9f0', xLabel: '对局回合数（轮）', yLabel: '场次', xFormat: function (v) { return v.toFixed(0); }
    });

    var allOk = winOk && firstOk && roundsOk && utilOk;
    var vs = $('verdict-summary');
    vs.className = 'verdict-summary ' + (allOk ? 'ok' : 'warn');
    vs.innerHTML = '<b>判定：</b>' +
      '胜率 ' + pct(res.winRateA, 2) + ' : ' + pct(res.winRateB, 2) + (winOk ? ' ✓' : ' ⚠') +
      '；先手 ' + pct(res.firstPlayerWinRate, 2) + (firstOk ? ' ✓' : ' ⚠') +
      '；平均 ' + fmt(res.avgRounds, 2) + ' 回合' + (roundsOk ? ' ✓' : ' ⚠') +
      '；能量利用率 ' + pct(util, 1) + '（A ' + pct(res.energyUtilization.A, 1) + ' / B ' + pct(res.energyUtilization.B, 1) + '）' + (utilOk ? ' ✓' : ' ⚠') +
      '。' + (allOk ? '当前配置满足全部数值目标（10,000 场，固定种子可复现）。' : '仍有指标偏离目标，需要继续调参。');

    renderDecks(res);
  }

  /* ---------------- 02 回放 ---------------- */
  function formatLog(e) {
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
      default:
        return '';
    }
    return '<div class="' + cls + '">' + text + '</div>';
  }

  function renderReplay() {
    var seed = (state.seed + state.replayOffset) >>> 0;
    var firstPlayer = (state.replayOffset % 2 === 0) ? 'A' : 'B';
    var s = Sim.runGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, seed, firstPlayer, 'aggro', 'control', true);
    var rounds = Sim.roundsOf(s);
    var winner = s.winner === 'A' ? 'A 快攻' : (s.winner === 'B' ? 'B 控制 / 法术组合' : '平局');
    $('replay-summary').innerHTML = '种子 ' + seed + '，' + sideSpan(firstPlayer) + ' 先手，胜者 <b>' + winner + '</b>，' + rounds + ' 回合，剩余生命 A ' + s.heroes.A.hp + ' / B ' + s.heroes.B.hp;
    var html = '';
    for (var i = 0; i < s.log.length; i++) html += formatLog(s.log[i]);
    $('replay-log').innerHTML = html || '<div class="log-line">（无日志）</div>';
    $('replay-log').scrollTop = 0;
  }

  /* ---------------- 运行模拟 ---------------- */
  function runSimulation() {
    if (!decksValid()) { refreshEditStatus(); return; }
    if (state.running) { state.pendingRun = true; return; }
    var seed = parseInt($('seed-input').value, 10);
    if (isNaN(seed) || seed < 0) seed = 20261229;
    state.seed = seed >>> 0;
    state.replayOffset = 0;
    state.running = true;
    state.pendingRun = false;
    var btn = $('run-sim-btn');
    btn.disabled = true;
    $('sim-status').textContent = '正在模拟 ' + state.n.toLocaleString('en-US') + ' 场…';
    $('sens-results').innerHTML = '';
    $('sens-status').textContent = '尚未运行';

    setTimeout(function () {
      var res = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, state.n, state.seed, { A: 'aggro', B: 'control' });
      state.res = res;
      state.running = false;
      btn.disabled = false;
      $('sim-status').textContent = '完成：' + res.n.toLocaleString('en-US') + ' 场，种子 ' + res.baseSeed + '，固定种子可复现';
      renderSimulation(res);
      renderReplay();
      if (state.pendingRun) { state.pendingRun = false; runSimulation(); }
    }, 30);
  }

  /* ---------------- 06 单卡敏感性（按卡组分别扰动） ---------------- */
  function runSensitivity() {
    if (state.sensRunning) return;
    state.sensRunning = true;
    var btn = $('sens-btn');
    btn.disabled = true;
    var status = $('sens-status');
    var container = $('sens-results');
    var tasks = [];
    ['A', 'B'].forEach(function (side) {
      var seen = {};
      DATA.DECKS[side].cards.forEach(function (pair) {
        if (!seen[pair[0]]) { seen[pair[0]] = true; tasks.push({ side: side, defId: pair[0] }); }
      });
    });
    var base = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, 1000, state.seed, { A: 'aggro', B: 'control' });
    var results = [];
    var idx = 0;

    function finish() {
      state.sensRunning = false;
      btn.disabled = false;
      status.textContent = '完成：' + tasks.length + ' 项 × 1,000 场；基线 A 胜率 ' + pct(base.winRateA, 2);
      results.sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); });
      var maxAbs = 0.0001;
      results.forEach(function (r) { if (Math.abs(r.delta) > maxAbs) maxAbs = Math.abs(r.delta); });
      var html = '';
      results.forEach(function (r, i) {
        var w = Math.max(2, Math.abs(r.delta) / maxAbs * 100);
        var sign = r.delta >= 0 ? '+' : '';
        html += '<div class="sens-row">' +
          '<span class="sens-rank">' + (i + 1) + '</span>' +
          '<span class="sens-card">' + esc(r.name) + '</span>' +
          '<span class="sens-side ' + (r.side === 'A' ? 'a' : 'b') + '">' + r.side + '，' + esc(r.label) + '</span>' +
          '<div class="sens-track"><div class="sens-fill' + (r.delta < 0 ? ' neg' : '') + '" style="width:' + w.toFixed(1) + '%"></div></div>' +
          '<span class="sens-val">' + sign + (r.delta * 100).toFixed(2) + 'pp</span>' +
          '</div>';
      });
      container.innerHTML = html;
    }

    function step() {
      if (idx >= tasks.length) { finish(); return; }
      var task = tasks[idx];
      var def = DATA.CARD_BY_ID[task.defId];
      status.textContent = '运行中 ' + (idx + 1) + ' / ' + tasks.length + '：' + task.side + '，' + def.name + '…';
      setTimeout(function () {
        var cards = JSON.parse(JSON.stringify(DATA.CARDS));
        var deckA = JSON.parse(JSON.stringify(DATA.DECKS.A.cards));
        var deckB = JSON.parse(JSON.stringify(DATA.DECKS.B.cards));
        var src = cards.filter(function (c) { return c.id === task.defId; })[0];
        var clone = JSON.parse(JSON.stringify(src));
        var newId = task.defId + '_P';
        clone.id = newId;
        var label;
        if (clone.type === 'minion') {
          clone.attack = (clone.attack || 0) + 1;
          label = '攻击 +1';
        } else if (clone.spell && typeof clone.spell.value === 'number') {
          clone.spell.value += 1;
          label = clone.spell.kind === 'aoeEnemyMinions' ? 'AOE 伤害 +1' :
            (clone.spell.kind === 'heal' ? '治疗 +1' : (clone.spell.kind === 'draw' ? '抽牌 +1' : '伤害 +1'));
        } else {
          label = '效果 +1';
        }
        cards.push(clone);
        var deck = task.side === 'A' ? deckA : deckB;
        deck.forEach(function (pair) { if (pair[0] === task.defId) pair[0] = newId; });
        var r = Sim.runMonteCarlo(cards, deckA, deckB, 1000, state.seed, { A: 'aggro', B: 'control' });
        results.push({ side: task.side, defId: task.defId, name: src.name, label: label, delta: r.winRateA - base.winRateA, winRateA: r.winRateA });
        idx++;
        step();
      }, 0);
    }
    step();
  }

  /* ---------------- 07 AI 策略对照 ---------------- */
  function runMatrix() {
    if (state.matrixRunning) return;
    state.matrixRunning = true;
    var btn = $('matrix-btn');
    btn.disabled = true;
    var status = $('matrix-status');
    var table = $('matrix-table');
    var combos = [
      { a: 'aggro', b: 'control', label: 'A 快攻贪心 vs B 控制贪心（默认）', n: 2000 },
      { a: 'aggro', b: 'random', label: 'A 快攻贪心 vs B 随机', n: 2000 },
      { a: 'random', b: 'control', label: 'A 随机 vs B 控制贪心', n: 2000 },
      { a: 'random', b: 'random', label: 'A 随机 vs B 随机', n: 2000 },
      { a: 'lookahead', b: 'control', label: 'A 快攻前瞻 vs B 控制贪心', n: 1000 },
      { a: 'aggro', b: 'lookahead', label: 'A 快攻贪心 vs B 控制前瞻', n: 1000 },
      { a: 'lookahead', b: 'lookahead', label: 'A 快攻前瞻 vs B 控制前瞻', n: 1000 }
    ];
    var rows = [];
    var idx = 0;

    function finish() {
      state.matrixRunning = false;
      btn.disabled = false;
      status.textContent = '完成：7 组（贪心/随机各 2,000 场，前瞻各 1,000 场；种子 ' + state.seed + '）';
      var html = '<thead><tr><th>策略组合</th><th class="num">场次</th><th class="num">A 胜率</th><th class="num">B 胜率</th><th class="num">先手胜率</th><th class="num">平均回合</th></tr></thead><tbody>';
      rows.forEach(function (row) {
        var r = row.r;
        html += '<tr><td>' + esc(row.label) + '</td>' +
          '<td class="num">' + r.n + '</td>' +
          '<td class="num">' + pct(r.winRateA, 2) + '</td>' +
          '<td class="num">' + pct(r.winRateB, 2) + '</td>' +
          '<td class="num">' + pct(r.firstPlayerWinRate, 2) + '</td>' +
          '<td class="num">' + r.avgRounds.toFixed(2) + '</td></tr>';
      });
      html += '</tbody>';
      table.innerHTML = html;
    }

    function step() {
      if (idx >= combos.length) { finish(); return; }
      var c = combos[idx];
      status.textContent = '运行中 ' + (idx + 1) + ' / ' + combos.length + '：' + c.label + '（' + c.n + ' 场）…';
      setTimeout(function () {
        var r = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, c.n, state.seed, { A: c.a, B: c.b });
        rows.push({ label: c.label, r: r });
        idx++;
        step();
      }, 0);
    }
    step();
  }

  /* ---------------- 08 自动调参 ---------------- */
  var TUNE_FIELDS = {
    minion: [{ key: 'cost', label: '费用' }, { key: 'attack', label: '攻击' }, { key: 'health', label: '生命' }],
    spell: [{ key: 'cost', label: '费用' }, { key: 'spellValue', label: '法术效果值' }]
  };

  function getTuneValue(def, field) {
    if (field === 'spellValue') return def.spell ? def.spell.value : 0;
    return def[field];
  }
  function setTuneValue(def, field, value) {
    if (field === 'spellValue') { if (def.spell) def.spell.value = value; }
    else def[field] = value;
  }

  function resetTuneOutput(msg) {
    state.tuneResult = null;
    $('tune-apply-btn').disabled = true;
    $('tune-table').innerHTML = '';
    $('tune-insight').innerHTML = '';
    $('tune-chart').innerHTML = '';
    $('tune-status').textContent = msg || '选择卡牌与字段后开始搜索';
  }

  function applyTuneDefaults() {
    var def = DATA.CARD_BY_ID[$('tune-card').value];
    if (!def) return;
    var field = $('tune-field').value;
    var cur = getTuneValue(def, field);
    var ranges = { cost: [0, 8], attack: [0, 10], health: [1, 15], spellValue: [0, 10] };
    var rg = ranges[field] || [0, 10];
    var lo = Math.max(rg[0], cur - 3);
    var hi = Math.min(rg[1], cur + 3);
    if (hi - lo < 2) { hi = Math.min(rg[1], cur + 3); lo = Math.max(rg[0], hi - 4); }
    $('tune-min').value = lo;
    $('tune-max').value = hi;
    $('tune-step').value = 1;
  }

  function decksContainingCard(defId) {
    var out = [];
    ['A', 'B'].forEach(function (side) {
      var deck = DATA.DECKS[side].cards;
      for (var i = 0; i < deck.length; i++) {
        if (deck[i][0] === defId && deck[i][1] > 0) { out.push(side); break; }
      }
    });
    return out;
  }

  function updateTuneFields() {
    var def = DATA.CARD_BY_ID[$('tune-card').value];
    if (!def) { resetTuneOutput('请选择卡牌。'); return; }
    var fields = def.type === 'minion' ? TUNE_FIELDS.minion : TUNE_FIELDS.spell;
    $('tune-field').innerHTML = fields.map(function (f) { return '<option value="' + f.key + '">' + f.label + '</option>'; }).join('');
    $('tune-field').value = def.type === 'minion' ? 'attack' : 'spellValue';
    applyTuneDefaults();
    var sides = decksContainingCard(def.id);
    var where = sides.length === 2 ? '同时在 A、B 两套卡组中，会同时影响双方' : ('在卡组 ' + sides.join('、') + ' 中');
    resetTuneOutput('已选择 ' + def.name + '（' + where + '），设置范围与目标后点击「开始搜索」。');
  }

  function refreshTuneCardOptions(keepValue) {
    var sel = $('tune-card');
    var prev = keepValue ? sel.value : null;
    var inDecks = {};
    ['A', 'B'].forEach(function (side) {
      DATA.DECKS[side].cards.forEach(function (p) { if (p[1] > 0) inDecks[p[0]] = true; });
    });
    var cards = DATA.CARDS.filter(function (c) { return inDecks[c.id]; });
    if (!cards.length) {
      sel.innerHTML = '<option value="">（当前卡组没有卡牌）</option>';
      resetTuneOutput('当前卡组为空，无法调参。');
      return;
    }
    sel.innerHTML = cards.map(function (c) {
      return '<option value="' + c.id + '">' + esc(c.name) + '（' + c.cost + '费 ' + (c.type === 'minion' ? c.attack + '/' + c.health : '法术') + '）</option>';
    }).join('');
    var preferred = (prev && cards.some(function (c) { return c.id === prev; })) ? prev :
      ((DATA.CARD_BY_ID['C05'] && cards.some(function (c) { return c.id === 'C05'; })) ? 'C05' : cards[0].id);
    sel.value = preferred;
    updateTuneFields();
    refreshTuneMultiRows();
  }

  function refreshTuneMultiRows() {
    var rows = document.querySelectorAll('#tune-param-list .tune-param-row');
    if (!rows.length) return;
    var cards = tuneCardsInDecks();
    rows.forEach(function (row) {
      var sel = row.querySelector('.tp-card');
      var prev = sel.value;
      sel.innerHTML = cards.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('');
      if (cards.some(function (c) { return c.id === prev; })) sel.value = prev;
      else sel.value = cards.length ? cards[0].id : '';
      syncParamRow(row, true);
    });
    updateTuneMultiSummary();
  }

  function initTuneControls() {
    refreshTuneCardOptions(false);
  }

  function runTune() {
    if (state.tuneRunning) return;
    if (!decksValid()) { $('tune-status').textContent = '当前卡组不是 20 张，请先补全卡组再搜索。'; return; }
    var id = $('tune-card').value;
    var def = DATA.CARD_BY_ID[id];
    if (!def) return;
    if (!decksContainingCard(id).length) {
      $('tune-status').textContent = '这张卡不在当前 A/B 卡组中，修改它不会影响模拟；请先在卡组编辑器把它加入某个卡组。';
      return;
    }
    var field = $('tune-field').value;
    var fieldLabel = $('tune-field').options[$('tune-field').selectedIndex].textContent;
    var target = parseFloat($('tune-target').value);
    if (isNaN(target)) target = 50;
    var min = parseInt($('tune-min').value, 10);
    var max = parseInt($('tune-max').value, 10);
    var step = parseInt($('tune-step').value, 10);
    var n = parseInt($('tune-n').value, 10) || 1000;
    if (isNaN(min) || isNaN(max) || max < min) { $('tune-status').textContent = '范围不合法：最大值必须 ≥ 最小值。'; return; }
    if (isNaN(step) || step < 1) step = 1;
    if (field === 'health' && min < 1) min = 1;
    if ((field === 'cost' || field === 'attack' || field === 'spellValue') && min < 0) min = 0;
    var values = [];
    for (var v = min; v <= max + 1e-9; v += step) values.push(v);
    if (values.length > 25) { $('tune-status').textContent = '区间内点数过多（>25），请增大步长或缩小范围。'; return; }
    if (values.length < 2) { $('tune-status').textContent = '至少需要 2 个取值点。'; return; }

    var original = getTuneValue(def, field);
    state.tuneRunning = true;
    $('tune-run-btn').disabled = true;
    $('tune-apply-btn').disabled = true;
    var results = [];
    var idx = 0;

    function finish() {
      setTuneValue(def, field, original);
      state.tuneRunning = false;
      $('tune-run-btn').disabled = false;
      var targetFrac = target / 100;
      var best = results[0];
      results.forEach(function (r) {
        if (Math.abs(r.winRateA - targetFrac) < Math.abs(best.winRateA - targetFrac) - 1e-12) best = r;
      });
      var originalRow = null;
      results.forEach(function (r) { if (r.value === original) originalRow = r; });
      state.tuneResult = { cardId: id, field: field, fieldLabel: fieldLabel, name: def.name, target: target, results: results, best: best, original: original, originalRow: originalRow, n: n };
      renderTuneResult();
    }

    function stepNext() {
      if (idx >= values.length) { finish(); return; }
      var value = values[idx];
      $('tune-status').textContent = '搜索中 ' + (idx + 1) + ' / ' + values.length + '：' + def.name + '，' + fieldLabel + ' = ' + value + '（' + n + ' 场）…';
      setTimeout(function () {
        setTuneValue(def, field, value);
        var r = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, n, state.seed, { A: 'aggro', B: 'control' });
        results.push({ value: value, winRateA: r.winRateA, winRateB: r.winRateB, avgRounds: r.avgRounds });
        idx++;
        stepNext();
      }, 0);
    }
    stepNext();
  }

  function renderTuneResult() {
    var t = state.tuneResult;
    if (!t) return;
    var results = t.results;
    var ys = results.map(function (r) { return r.winRateA * 100; });
    var yMin = Math.max(0, Math.floor(Math.min.apply(null, ys) - 4));
    var yMax = Math.min(100, Math.ceil(Math.max.apply(null, ys) + 4));
    if (yMax - yMin < 12) { var mid = (yMax + yMin) / 2; yMin = Math.max(0, mid - 6); yMax = Math.min(100, mid + 6); }
    Charts.drawXY($('tune-chart'), {
      width: 620, height: 300,
      xDomain: [results[0].value, results[results.length - 1].value],
      yDomain: [yMin, yMax],
      xLabel: t.fieldLabel, yLabel: 'A 胜率',
      xFormat: function (v) { return v.toFixed(0); },
      yFormat: function (v) { return v.toFixed(0) + '%'; },
      series: [{
        name: 'A 胜率', color: '#4cc9f0', width: 2.4, showDots: true, dotRadius: 3.2,
        points: results.map(function (r) { return { x: r.value, y: r.winRateA * 100, title: t.fieldLabel + ' = ' + r.value + ' → A ' + pct(r.winRateA, 1) }; })
      }],
      markers: [{ x: t.best.value, label: '推荐 ' + t.best.value }],
      legend: [{ name: 'A 胜率（每点 ' + t.n + ' 场，种子 ' + state.seed + '）', color: '#4cc9f0' }]
    });

    var html = '<thead><tr><th class="num">' + esc(t.fieldLabel) + '</th><th class="num">A 胜率</th><th class="num">B 胜率</th><th class="num">平均回合</th><th>结果</th></tr></thead><tbody>';
    results.forEach(function (r) {
      var isBest = r === t.best;
      html += '<tr><td class="num">' + r.value + '</td><td class="num' + (isBest ? ' best' : '') + '">' + pct(r.winRateA, 2) + '</td><td class="num">' + pct(r.winRateB, 2) + '</td><td class="num">' + r.avgRounds.toFixed(2) + '</td><td>' + (isBest ? '<span class="tag ok">推荐</span>' : (r.value === t.original ? '<span class="tag info">原值</span>' : '')) + '</td></tr>';
    });
    html += '</tbody>';
    $('tune-table').innerHTML = html;

    var lines = ['<b>推荐值：</b>' + esc(t.name) + '，' + esc(t.fieldLabel) + ' = <b>' + t.best.value + '</b> → A 胜率 <b>' + pct(t.best.winRateA, 2) + '</b>（目标 ' + t.target + '%，每点 ' + t.n + ' 场）。'];
    if (t.originalRow) lines.push('原值 ' + t.original + ' 的 A 胜率为 ' + pct(t.originalRow.winRateA, 2) + '。');
    lines.push('提示：搜索结束后已自动恢复原值；点「应用推荐值」才会写入卡表并重新跑 10,000 场。');
    $('tune-insight').innerHTML = lines.join('');
    $('tune-apply-btn').disabled = false;
    $('tune-status').textContent = '搜索完成：' + results.length + ' 个取值点 × ' + t.n + ' 场（种子 ' + state.seed + '）';
  }

  function applyTuneResult() {
    var t = state.tuneResult;
    if (!t) return;
    var def = DATA.CARD_BY_ID[t.cardId];
    if (!def) return;
    setTuneValue(def, t.field, t.best.value);
    renderCardEditor();
    renderValue();
    renderDecks(state.res);
    refreshEditStatus('已应用自动调参：' + t.name + '，' + t.fieldLabel + ' = ' + t.best.value + '（正在重新模拟）', 'ok');
    scheduleSimulationAfterEdit();
    $('tune-apply-btn').disabled = true;
    state.tuneResult = null;
    $('tune-status').textContent = '已应用推荐值：' + t.name + '，' + t.fieldLabel + ' = ' + t.best.value + '，正在重新模拟…';
  }

  /* ---------------- 08 多参数联合调参 ---------------- */
  function tuneCardsInDecks() {
    var inDecks = {};
    ['A', 'B'].forEach(function (side) {
      DATA.DECKS[side].cards.forEach(function (p) { if (p[1] > 0) inDecks[p[0]] = true; });
    });
    return DATA.CARDS.filter(function (c) { return inDecks[c.id]; });
  }

  function tuneFieldLabel(field) {
    var all = TUNE_FIELDS.minion.concat(TUNE_FIELDS.spell);
    for (var i = 0; i < all.length; i++) if (all[i].key === field) return all[i].label;
    return field;
  }

  function applyParamRangeDefaults(row) {
    var def = DATA.CARD_BY_ID[row.querySelector('.tp-card').value];
    if (!def) return;
    var field = row.querySelector('.tp-field').value;
    var cur = getTuneValue(def, field);
    var ranges = { cost: [0, 8], attack: [0, 10], health: [1, 15], spellValue: [0, 10] };
    var rg = ranges[field] || [0, 10];
    var lo = Math.max(rg[0], cur - 2);
    var hi = Math.min(rg[1], cur + 2);
    if (hi - lo < 2) { hi = Math.min(rg[1], cur + 2); lo = Math.max(rg[0], hi - 3); }
    row.querySelector('.tp-min').value = lo;
    row.querySelector('.tp-max').value = hi;
    row.querySelector('.tp-step').value = 1;
  }

  function syncParamRow(row, resetRange) {
    var def = DATA.CARD_BY_ID[row.querySelector('.tp-card').value];
    if (!def) return;
    var fsel = row.querySelector('.tp-field');
    var prev = fsel.value;
    var fields = def.type === 'minion' ? TUNE_FIELDS.minion : TUNE_FIELDS.spell;
    fsel.innerHTML = fields.map(function (f) { return '<option value="' + f.key + '">' + f.label + '</option>'; }).join('');
    if (fields.some(function (f) { return f.key === prev; })) fsel.value = prev;
    else fsel.value = def.type === 'minion' ? 'attack' : 'spellValue';
    if (resetRange) applyParamRangeDefaults(row);
  }

  function addTuneParamRow(cardId, fieldKey) {
    var list = $('tune-param-list');
    if (list.querySelectorAll('.tune-param-row').length >= 3) { $('tune-multi-status').textContent = '最多同时搜索 3 个参数。'; return; }
    var cards = tuneCardsInDecks();
    if (!cards.length) { $('tune-multi-status').textContent = '当前卡组为空，无法添加参数。'; return; }
    var used = {};
    list.querySelectorAll('.tp-card').forEach(function (s) { used[s.value] = true; });
    var card = cardId ? DATA.CARD_BY_ID[cardId] : null;
    if (card && !cards.some(function (c) { return c.id === card.id; })) card = null;
    if (!card) {
      for (var i = 0; i < cards.length; i++) if (!used[cards[i].id]) { card = cards[i]; break; }
    }
    if (!card) card = cards[0];
    var fields = card.type === 'minion' ? TUNE_FIELDS.minion : TUNE_FIELDS.spell;
    var row = document.createElement('div');
    row.className = 'tune-param-row';
    row.innerHTML = '<label>卡牌 <select class="tp-card">' + cards.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>字段 <select class="tp-field"></select></label>' +
      '<label>最小值 <input class="tp-min" type="number" step="1"></label>' +
      '<label>最大值 <input class="tp-max" type="number" step="1"></label>' +
      '<label>步长 <input class="tp-step" type="number" value="1" min="1" max="5" step="1"></label>' +
      '<button type="button" class="dc-btn tp-remove" title="移除该参数">×</button>';
    row.querySelector('.tp-card').value = card.id;
    row.querySelector('.tp-field').innerHTML = fields.map(function (f) { return '<option value="' + f.key + '">' + f.label + '</option>'; }).join('');
    var fk = fieldKey || (card.type === 'minion' ? 'attack' : 'spellValue');
    if (fields.some(function (f) { return f.key === fk; })) row.querySelector('.tp-field').value = fk;
    else row.querySelector('.tp-field').value = fields[0].key;
    list.appendChild(row);
    applyParamRangeDefaults(row);
    updateTuneMultiSummary();
  }

  function collectTuneParams() {
    var rows = Array.prototype.slice.call(document.querySelectorAll('#tune-param-list .tune-param-row'));
    if (!rows.length) return { error: '请至少添加 1 个参数。' };
    var params = [], seen = {}, i, j;
    for (i = 0; i < rows.length; i++) {
      var row = rows[i];
      var id = row.querySelector('.tp-card').value;
      var field = row.querySelector('.tp-field').value;
      var def = DATA.CARD_BY_ID[id];
      if (!def) return { error: '第 ' + (i + 1) + ' 个参数的卡牌无效。' };
      if (!decksContainingCard(id).length) return { error: def.name + ' 不在当前 A/B 卡组中，请先加入卡组或移除该参数。' };
      var key = id + '|' + field;
      if (seen[key]) return { error: '参数重复：' + def.name + '，' + tuneFieldLabel(field) + ' 被选择了多次。' };
      seen[key] = true;
      var min = parseInt(row.querySelector('.tp-min').value, 10);
      var max = parseInt(row.querySelector('.tp-max').value, 10);
      var step = parseInt(row.querySelector('.tp-step').value, 10);
      if (isNaN(min) || isNaN(max) || max < min) return { error: def.name + '，' + tuneFieldLabel(field) + '：最大值必须 ≥ 最小值。' };
      if (isNaN(step) || step < 1) step = 1;
      if (field === 'health' && min < 1) min = 1;
      if (field !== 'health' && min < 0) min = 0;
      var values = [];
      for (var v = min; v <= max + 1e-9; v += step) values.push(v);
      if (!values.length) return { error: def.name + '，' + tuneFieldLabel(field) + '：范围为空。' };
      params.push({ cardId: id, field: field, cardName: def.name, fieldLabel: tuneFieldLabel(field), values: values, original: getTuneValue(def, field) });
    }
    var combos = [[]];
    for (i = 0; i < params.length; i++) {
      var next = [];
      for (j = 0; j < combos.length; j++) {
        for (var k = 0; k < params[i].values.length; k++) next.push(combos[j].concat([params[i].values[k]]));
      }
      combos = next;
    }
    if (combos.length > 60) return { error: '组合数 ' + combos.length + ' 超过上限 60，请缩小范围、增大步长或减少参数。' };
    var n = parseInt($('tune-multi-n').value, 10) || 500;
    return { params: params, combos: combos, n: n, error: null };
  }

  function updateTuneMultiSummary() {
    var warnEl = $('tune-param-warn');
    if (!warnEl) return;
    var col = collectTuneParams();
    if (col.error) {
      warnEl.textContent = col.error;
      warnEl.className = 'hint warn';
      return;
    }
    warnEl.textContent = '当前 ' + col.params.length + ' 个参数，共 ' + col.combos.length + ' 个组合 × ' + col.n + ' 场 = ' + (col.combos.length * col.n).toLocaleString('en-US') + ' 场模拟。';
    warnEl.className = 'hint';
  }

  function runTuneMulti() {
    if (state.tuneMultiRunning) return;
    if (!decksValid()) { $('tune-multi-status').textContent = '当前卡组不是 20 张，请先补全卡组再搜索。'; return; }
    var col = collectTuneParams();
    if (col.error) { $('tune-multi-status').textContent = col.error; return; }
    var target = parseFloat($('tune-multi-target').value);
    if (isNaN(target)) target = 50;
    var n = col.n;
    state.tuneMultiRunning = true;
    $('tune-multi-run-btn').disabled = true;
    $('tune-multi-apply-btn').disabled = true;
    state.tuneMultiResult = null;
    var results = [], idx = 0;

    function restoreAll() {
      col.params.forEach(function (p) { setTuneValue(DATA.CARD_BY_ID[p.cardId], p.field, p.original); });
    }
    function finish() {
      restoreAll();
      state.tuneMultiRunning = false;
      $('tune-multi-run-btn').disabled = false;
      var targetFrac = target / 100;
      var best = results[0];
      results.forEach(function (r) { if (Math.abs(r.winRateA - targetFrac) < Math.abs(best.winRateA - targetFrac) - 1e-12) best = r; });
      var origCombo = col.params.map(function (p) { return p.original; });
      var origRow = null;
      results.forEach(function (r) {
        var eq = true;
        for (var q = 0; q < origCombo.length; q++) if (r.combo[q] !== origCombo[q]) { eq = false; break; }
        if (eq) origRow = r;
      });
      state.tuneMultiResult = { params: col.params, target: target, n: n, results: results, best: best, origRow: origRow, original: origCombo };
      renderTuneMultiResult();
    }
    function stepNext() {
      if (idx >= col.combos.length) { finish(); return; }
      var combo = col.combos[idx];
      $('tune-multi-status').textContent = '联合搜索 ' + (idx + 1) + ' / ' + col.combos.length + '：' + col.params.map(function (p, i) { return p.cardName + ' ' + p.fieldLabel + '=' + combo[i]; }).join('，') + '（' + n + ' 场）…';
      setTimeout(function () {
        col.params.forEach(function (p, i) { setTuneValue(DATA.CARD_BY_ID[p.cardId], p.field, combo[i]); });
        var r = Sim.runMonteCarlo(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, n, state.seed, { A: 'aggro', B: 'control' });
        results.push({ combo: combo.slice(), winRateA: r.winRateA, winRateB: r.winRateB, avgRounds: r.avgRounds });
        idx++;
        stepNext();
      }, 0);
    }
    stepNext();
  }

  function renderTuneMultiResult() {
    var t = state.tuneMultiResult;
    if (!t) return;
    var targetFrac = t.target / 100;
    var sorted = t.results.slice().sort(function (a, b) { return Math.abs(a.winRateA - targetFrac) - Math.abs(b.winRateA - targetFrac); });
    var ys = sorted.map(function (r) { return r.winRateA * 100; });
    var yMin = Math.max(0, Math.floor(Math.min.apply(null, ys) - 4));
    var yMax = Math.min(100, Math.ceil(Math.max.apply(null, ys) + 4));
    if (yMax - yMin < 12) { var mid = (yMax + yMin) / 2; yMin = Math.max(0, mid - 6); yMax = Math.min(100, mid + 6); }
    Charts.drawXY($('tune-multi-chart'), {
      width: 620, height: 300,
      xDomain: [1, Math.max(2, sorted.length)], yDomain: [yMin, yMax],
      xLabel: '组合排名（按接近目标 A 胜率排序）', yLabel: 'A 胜率',
      xFormat: function (v) { return v.toFixed(0); }, yFormat: function (v) { return v.toFixed(0) + '%'; },
      series: [{
        name: 'A 胜率', color: '#f0b35a', width: 2.2, showDots: true, dotRadius: sorted.length > 30 ? 2.2 : 3.2,
        points: sorted.map(function (r, i) {
          return { x: i + 1, y: r.winRateA * 100, title: t.params.map(function (p, j) { return p.cardName + ' ' + p.fieldLabel + '=' + r.combo[j]; }).join('，') + ' → A ' + pct(r.winRateA, 1) };
        })
      }],
      markers: [{ x: 1, label: '最优组合' }],
      legend: [{ name: '共 ' + sorted.length + ' 个组合 × ' + t.n + ' 场（种子 ' + state.seed + '）', color: '#f0b35a' }]
    });

    var show = sorted.slice(0, Math.min(12, sorted.length));
    var html = '<thead><tr><th>排名</th>' + t.params.map(function (p) { return '<th>' + esc(p.cardName + '，' + p.fieldLabel) + '</th>'; }).join('') +
      '<th class="num">A 胜率</th><th class="num">B 胜率</th><th class="num">平均回合</th><th>结果</th></tr></thead><tbody>';
    show.forEach(function (r, i) {
      var isBest = r === t.best;
      html += '<tr><td>' + (i + 1) + '</td>' +
        r.combo.map(function (v) { return '<td class="num">' + v + '</td>'; }).join('') +
        '<td class="num' + (isBest ? ' best' : '') + '">' + pct(r.winRateA, 2) + '</td>' +
        '<td class="num">' + pct(r.winRateB, 2) + '</td>' +
        '<td class="num">' + r.avgRounds.toFixed(2) + '</td>' +
        '<td>' + (isBest ? '<span class="tag ok">推荐</span>' : (r === t.origRow ? '<span class="tag info">原组合</span>' : '')) + '</td></tr>';
    });
    html += '</tbody>';
    $('tune-multi-table').innerHTML = html;

    var bestText = t.params.map(function (p, i) { return esc(p.cardName + '，' + p.fieldLabel) + ' = <b>' + t.best.combo[i] + '</b>'; }).join('，');
    var lines = ['<b>最优组合：</b>' + bestText + ' → A 胜率 <b>' + pct(t.best.winRateA, 2) + '</b>（目标 ' + t.target + '%，每个组合 ' + t.n + ' 场）。'];
    if (t.origRow) lines.push('原组合的 A 胜率为 ' + pct(t.origRow.winRateA, 2) + '。');
    lines.push('共 ' + sorted.length + ' 个组合，表中展示最接近目标的前 ' + show.length + ' 名；搜索结束后已恢复原值，点「应用最优组合」才会写入全部参数。');
    $('tune-multi-insight').innerHTML = lines.join('');
    $('tune-multi-apply-btn').disabled = false;
    $('tune-multi-status').textContent = '联合搜索完成：' + sorted.length + ' 个组合 × ' + t.n + ' 场（种子 ' + state.seed + '）';
  }

  function applyTuneMultiResult() {
    var t = state.tuneMultiResult;
    if (!t) return;
    var lines = [];
    t.params.forEach(function (p, i) {
      var def = DATA.CARD_BY_ID[p.cardId];
      if (!def) return;
      setTuneValue(def, p.field, t.best.combo[i]);
      lines.push(p.cardName + '，' + p.fieldLabel + ' = ' + t.best.combo[i]);
    });
    renderCardEditor();
    renderValue();
    renderDecks(state.res);
    refreshTuneCardOptions(true);
    refreshEditStatus('已应用自动调参组合：' + lines.join('，') + '（正在重新模拟）', 'ok');
    scheduleSimulationAfterEdit();
    $('tune-multi-apply-btn').disabled = true;
    state.tuneMultiResult = null;
    $('tune-multi-status').textContent = '已应用最优组合：' + lines.join('，') + '，正在重新模拟…';
  }

  function setTuneMode(mode) {
    $('tune-tab-single').classList.toggle('active', mode === 'single');
    $('tune-tab-multi').classList.toggle('active', mode === 'multi');
    $('tune-single-view').classList.toggle('hidden', mode !== 'single');
    $('tune-multi-view').classList.toggle('hidden', mode !== 'multi');
    if (mode === 'multi') {
      if (!$('tune-param-list').querySelector('.tune-param-row')) { addTuneParamRow(); }
      updateTuneMultiSummary();
    }
  }

  /* ---------------- 02 手动试玩 ---------------- */
  function manualPolicyFor(side) { return side === 'A' ? 'aggro' : 'control'; }

  function advanceManualAI() {
    var m = state.manual, g = m.game;
    var guard = 0;
    while (g && !g.over && g.active !== m.playerSide && guard++ < 8) {
      AI.takeTurn(g, g.active, manualPolicyFor(g.active));
    }
  }

  function startManualGame(side) {
    var m = state.manual;
    if (side === 'A' || side === 'B') m.playerSide = side;
    m.pending = null;
    m.msg = '';
    var seed = (state.seed + 5000 + (m.counter++)) >>> 0;
    m.seed = seed;
    m.game = Engine.createGame(DATA.CARDS, DATA.DECKS.A.cards, DATA.DECKS.B.cards, seed, 'A', { logging: true });
    if (m.game.active !== m.playerSide) advanceManualAI();
    renderManual();
  }

  function executeManualAction(action) {
    var m = state.manual, g = m.game;
    if (!g) return;
    var res = Engine.applyAction(g, action);
    if (!res.ok) {
      m.msg = '无法执行：' + res.reason;
      m.pending = null;
      renderManual();
      return;
    }
    m.pending = null;
    m.msg = '';
    if (!g.over) advanceManualAI();
    renderManual();
  }

  function renderManual() {
    var m = state.manual, g = m.game;
    if (!g) return;
    var me = m.playerSide, opp = Engine.other(me);
    var legal = Engine.getLegalActions(g, me);
    var pending = m.pending;
    var activeTurn = !g.over && g.active === me;

    function hasTarget(kind, uid) {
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

    function heroHtml(side, role) {
      var h = g.heroes[side];
      var targetable = role === 'enemyHero' && hasTarget('enemyHero');
      return '<div class="hero-box' + (targetable ? ' targetable' : '') + '" data-mrole="' + role + '">' +
        '<span class="hero-name"><i class="dot dot-' + side.toLowerCase() + '"></i>' + sideName(side) + '方英雄</span>' +
        '<span class="hero-hp"><b>' + h.hp + '</b><span>/' + h.maxHp + ' HP</span></span>' +
        '<span class="hero-meta">能量 ' + h.energy + '，手牌 ' + g.hands[side].length + '，牌库 ' + g.decks[side].length + '</span>' +
        '</div>';
    }

    function minionHtml(mn, side, role) {
      var def = DATA.CARD_BY_ID[mn.defId] || {};
      var isFriendly = role === 'friendlyMinion';
      var targetable = false;
      if (role === 'enemyMinion') targetable = hasTarget('enemyMinion', mn.uid);
      if (isFriendly && pending && pending.kind === 'play') targetable = hasTarget('friendlyMinion', mn.uid);
      var canAttack = isFriendly && activeTurn && mn.canAttack && !mn.hasAttacked && mn.attack > 0;
      var selected = isFriendly && pending && pending.kind === 'attack' && pending.attackerUid === mn.uid;
      var cls = 'minion-card side-' + side;
      if (targetable) cls += ' targetable';
      if (canAttack) cls += ' can-attack';
      if (selected) cls += ' selected';
      var tags = [];
      if (mn.keywords.indexOf('taunt') !== -1) tags.push('嘲讽');
      if (mn.keywords.indexOf('charge') !== -1) tags.push('冲锋');
      var status = '';
      if (isFriendly) {
        if (mn.hasAttacked) status = '已攻击';
        else if (mn.canAttack) status = '可攻击';
        else status = '召唤失调';
      }
      return '<div class="' + cls + '" data-mrole="' + role + '" data-uid="' + mn.uid + '" title="' + esc(mn.name + '：' + (def.text || '')) + '">' +
        '<div class="mc-top"><span class="mc-name">' + esc(mn.name) + '</span><span class="mc-cost">' + mn.cost + '费</span></div>' +
        '<div class="mc-stats"><span class="mc-atk">攻 ' + mn.attack + '</span><span class="mc-hp">血 ' + mn.health + '</span></div>' +
        (tags.length ? '<div class="mc-tags">' + tags.join('，') + '</div>' : '') +
        (status ? '<div class="mc-status">' + status + '</div>' : '') +
        '</div>';
    }

    var oppBoard = g.boards[opp].map(function (mn) { return minionHtml(mn, opp, 'enemyMinion'); }).join('');
    var myBoard = g.boards[me].map(function (mn) { return minionHtml(mn, me, 'friendlyMinion'); }).join('');

    var handHtml = '';
    g.hands[me].forEach(function (c, idx) {
      var playable = legal.some(function (a) { return a.type === 'playCard' && a.handIndex === idx; });
      var cost = c.type === 'spell' ? Engine.getSpellCost(g, me, c) : c.cost;
      var selected = pending && pending.kind === 'play' && pending.handIndex === idx;
      var cls = 'hand-card' + (playable ? ' playable' : ' disabled') + (selected ? ' selected' : '');
      var statLine = c.type === 'minion' ? ('攻 ' + c.attack + ' / 血 ' + c.health) : '法术';
      handHtml += '<button type="button" class="' + cls + '" data-mrole="handCard" data-hand-index="' + idx + '">' +
        '<div class="hc-top"><span class="hc-name">' + esc(c.name) + '</span><span class="hc-cost">' + cost + ' 费</span></div>' +
        '<div class="hc-stats">' + statLine + '</div>' +
        '<div class="hc-text">' + esc((DATA.CARD_BY_ID[c.defId] || {}).text || '') + '</div>' +
        '</button>';
    });
    if (!g.hands[me].length) handHtml = '<div class="board-empty">（手牌为空）</div>';

    var hpLegal = legal.some(function (a) { return a.type === 'heroPower'; });
    var actionsHtml = '<div class="manual-actions">' +
      '<button type="button" class="btn" data-mrole="heroPower"' + (hpLegal ? '' : ' disabled') + '>英雄技能（2 费打 1）</button>' +
      '<button type="button" class="btn btn-ghost" data-mrole="endTurn"' + (activeTurn ? '' : ' disabled') + '>结束回合</button>' +
      (m.msg ? '<span class="manual-msg">' + esc(m.msg) + '</span>' : '') +
      '</div>';

    var statusText;
    if (g.over) {
      var result = g.winner === me ? '你赢了' : (g.winner === 'draw' ? '平局' : '你输了');
      statusText = '对局结束：' + result + '，' + Sim.roundsOf(g) + ' 回合，生命 ' + g.heroes[me].hp + ' : ' + g.heroes[opp].hp;
    } else if (activeTurn) {
      statusText = '第 ' + Math.ceil(g.turn / 2) + ' 轮，你的回合，种子 ' + m.seed;
    } else {
      statusText = 'AI 回合…（种子 ' + m.seed + '）';
    }
    $('manual-status').textContent = statusText;

    $('manual-game').innerHTML =
      '<div class="side-board enemy-side">' +
        '<div class="hero-row">' + heroHtml(opp, 'enemyHero') + '</div>' +
        '<div class="board-row">' + (oppBoard || '<div class="board-empty">（敌方空场）</div>') + '</div>' +
      '</div>' +
      '<div class="side-board player-side">' +
        '<div class="hero-row">' + heroHtml(me, 'playerHero') + '</div>' +
        '<div class="board-row">' + (myBoard || '<div class="board-empty">（你的场面为空）</div>') + '</div>' +
        '<div class="hand-row">' + handHtml + '</div>' +
        actionsHtml +
      '</div>';

    $('manual-side-a').classList.toggle('active', me === 'A');
    $('manual-side-b').classList.toggle('active', me === 'B');

    var logHtml = '';
    for (var i = 0; i < g.log.length; i++) logHtml += formatLog(g.log[i]);
    $('manual-log').innerHTML = logHtml || '<div class="log-line">（暂无日志）</div>';
    $('manual-log').scrollTop = $('manual-log').scrollHeight;
  }

  function onManualClick(e) {
    var m = state.manual, g = m.game;
    if (!g) return;
    var el = e.target && e.target.closest ? e.target.closest('[data-mrole]') : null;
    if (!el) return;
    var role = el.getAttribute('data-mrole');
    var me = m.playerSide;
    var legal = Engine.getLegalActions(g, me);

    if (role === 'handCard') {
      if (g.over || g.active !== me) return;
      var idx = parseInt(el.getAttribute('data-hand-index'), 10);
      var acts = legal.filter(function (a) { return a.type === 'playCard' && a.handIndex === idx; });
      if (!acts.length) { m.msg = '这张牌当前无法打出（费用不足、目标不合法或场面已满）'; renderManual(); return; }
      if (acts.length === 1) { executeManualAction(acts[0]); return; }
      m.pending = { kind: 'play', handIndex: idx, targets: acts };
      m.msg = '请选择目标';
      renderManual();
      return;
    }

    if (role === 'heroPower') {
      if (!legal.some(function (a) { return a.type === 'heroPower'; })) { m.msg = '能量不足或本回合已使用英雄技能'; renderManual(); return; }
      executeManualAction({ type: 'heroPower', side: me });
      return;
    }

    if (role === 'endTurn') {
      if (g.over || g.active !== me) return;
      executeManualAction({ type: 'endTurn', side: me });
      return;
    }

    if (role === 'friendlyMinion') {
      var uid = el.getAttribute('data-uid');
      if (m.pending && m.pending.kind === 'play') {
        var pact = m.pending.targets.filter(function (a) { return a.target && a.target.kind === 'friendlyMinion' && a.target.uid === uid; })[0];
        if (pact) executeManualAction(pact); else { m.msg = '该随从不是合法目标'; renderManual(); }
        return;
      }
      if (g.over || g.active !== me) return;
      var atks = legal.filter(function (a) { return a.type === 'attack' && a.attackerUid === uid; });
      if (m.pending && m.pending.kind === 'attack' && m.pending.attackerUid === uid) { m.pending = null; m.msg = ''; renderManual(); return; }
      if (!atks.length) { m.msg = '这个随从本回合不能攻击'; renderManual(); return; }
      m.pending = { kind: 'attack', attackerUid: uid, targets: atks };
      m.msg = '选择攻击目标';
      renderManual();
      return;
    }

    if (role === 'enemyHero' || role === 'enemyMinion') {
      if (!m.pending || g.over || g.active !== me) return;
      var tuid = el.getAttribute('data-uid');
      var chosen = null;
      for (var i = 0; i < m.pending.targets.length; i++) {
        var a = m.pending.targets[i], t = a.target;
        if (role === 'enemyHero') {
          if (m.pending.kind === 'play' && t.kind === 'enemyHero') { chosen = a; break; }
          if (m.pending.kind === 'attack' && t.kind === 'hero') { chosen = a; break; }
        } else {
          if (m.pending.kind === 'play' && t.kind === 'enemyMinion' && t.uid === tuid) { chosen = a; break; }
          if (m.pending.kind === 'attack' && t.kind === 'minion' && t.uid === tuid) { chosen = a; break; }
        }
      }
      if (chosen) executeManualAction(chosen);
      else { m.msg = '该目标不合法（有嘲讽随从时不能攻击英雄或其他随从）'; renderManual(); }
    }
  }

  function switchTab(tab) {
    state.tab = tab;
    $('tab-replay').classList.toggle('active', tab === 'replay');
    $('tab-manual').classList.toggle('active', tab === 'manual');
    $('replay-view').classList.toggle('hidden', tab !== 'replay');
    $('manual-view').classList.toggle('hidden', tab !== 'manual');
    if (tab === 'manual') {
      if (!state.manual.game) startManualGame('A'); else renderManual();
    } else {
      renderReplay();
    }
  }

  /* ---------------- 工作台导航 ---------------- */
  var VIEW_TITLES = {
    overview: '工作台概览', sim: '模拟与平衡判定', replay: '单局体验', value: '费用-价值曲线',
    prob: '关键牌上手率', decks: '卡组与费用曲线', sens: '单卡敏感性', matrix: 'AI 策略对照',
    tune: '自动调参', notes: '设计说明'
  };

  function viewExists(name) {
    return !!document.querySelector('.view[data-view="' + name + '"]');
  }

  function showView(name) {
    if (!viewExists(name)) name = 'overview';
    document.querySelectorAll('.view').forEach(function (v) {
      v.classList.toggle('active', v.getAttribute('data-view') === name);
    });
    document.querySelectorAll('.nav-item').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === name);
    });
    var title = $('topbar-title');
    if (title) title.textContent = VIEW_TITLES[name] || '工作台概览';
    try {
      if (window.history && history.replaceState) history.replaceState(null, '', '#' + name);
      else window.location.hash = name;
    } catch (err) { /* file:// 下忽略地址栏更新失败 */ }
    window.scrollTo(0, 0);
  }

  function initWorkbenchNav() {
    document.addEventListener('click', function (e) {
      var trigger = e.target && e.target.closest ? e.target.closest('.nav-item, .tool-card') : null;
      if (!trigger) return;
      var view = trigger.getAttribute('data-view');
      if (!view) return; // 外链：可视化试玩桌
      e.preventDefault();
      showView(view);
    });
    window.addEventListener('hashchange', function () {
      var h = (window.location.hash || '').replace('#', '');
      if (h) showView(h);
    });
    var initial = (window.location.hash || '').replace('#', '');
    showView(viewExists(initial) ? initial : 'overview');
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    $('run-sim-btn').addEventListener('click', runSimulation);
    $('seed-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') runSimulation(); });
    $('replay-btn').addEventListener('click', function () { state.replayOffset++; renderReplay(); });
    $('sens-btn').addEventListener('click', runSensitivity);
    $('tab-replay').addEventListener('click', function () { switchTab('replay'); });
    $('tab-manual').addEventListener('click', function () { switchTab('manual'); });
    $('manual-new-btn').addEventListener('click', function () { startManualGame(); });
    $('manual-side-a').addEventListener('click', function () { startManualGame('A'); });
    $('manual-side-b').addEventListener('click', function () { startManualGame('B'); });
    $('manual-game').addEventListener('click', onManualClick);
    $('decks').addEventListener('click', onDeckClick);
    $('card-editor').addEventListener('input', onCardEdit);
    $('reset-edit-btn').addEventListener('click', resetDefaults);
    $('export-json-btn').addEventListener('click', exportJson);
    $('export-md-btn').addEventListener('click', exportMarkdown);
    $('matrix-btn').addEventListener('click', runMatrix);
    $('tune-run-btn').addEventListener('click', runTune);
    $('tune-apply-btn').addEventListener('click', applyTuneResult);
    $('tune-card').addEventListener('change', updateTuneFields);
    $('tune-field').addEventListener('change', function () { applyTuneDefaults(); resetTuneOutput('字段已切换，设置范围与目标后重新搜索。'); });
    $('tune-tab-single').addEventListener('click', function () { setTuneMode('single'); });
    $('tune-tab-multi').addEventListener('click', function () { setTuneMode('multi'); });
    $('tune-add-param-btn').addEventListener('click', function () { addTuneParamRow(); });
    $('tune-multi-run-btn').addEventListener('click', runTuneMulti);
    $('tune-multi-apply-btn').addEventListener('click', applyTuneMultiResult);
    $('tune-multi-n').addEventListener('change', updateTuneMultiSummary);
    $('tune-param-list').addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('.tp-remove') : null;
      if (btn) {
        var row = btn.closest('.tune-param-row');
        if (row && row.parentNode) row.parentNode.removeChild(row);
        updateTuneMultiSummary();
      }
    });
    $('tune-param-list').addEventListener('change', function (e) {
      var row = e.target && e.target.closest ? e.target.closest('.tune-param-row') : null;
      if (!row) return;
      if (e.target.classList.contains('tp-card')) syncParamRow(row, true);
      else if (e.target.classList.contains('tp-field')) applyParamRangeDefaults(row);
      updateTuneMultiSummary();
    });
    $('tune-param-list').addEventListener('input', function (e) {
      if (e.target && e.target.type === 'number') updateTuneMultiSummary();
    });
    initTuneControls();
    addTuneParamRow();
    addTuneParamRow();
    initWorkbenchNav();

    renderCardEditor();
    refreshEditStatus();
    renderValue();
    renderProbability();
    renderDecks(null);
    renderReplay();
    runSimulation();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
