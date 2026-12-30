/*
 * sim.js — 单局驱动 / 蒙特卡洛与统计。不依赖 DOM，可在 Node 中跑。
 */
(function (global) {
  'use strict';
  var CCG = global.CCG || (global.CCG = {});
  var Engine = CCG.Engine;
  var AI = CCG.AI;
  var RULES = CCG.DATA.RULES;

  var SUM_KEYS = [
    'energySpent', 'energyAvailable', 'cardsDrawn', 'cardsPlayed', 'spellsCast', 'minionsPlayed',
    'heroPowerUses', 'fatigueDamage', 'heroDamageDealt', 'minionDamageDealt', 'healingDone',
    'flamestrikeCasts', 'flamestrikeHits', 'flamestrikeKills', 'bankerCasts'
  ];

  function roundsOf(state) {
    return Math.max(1, Math.ceil(state.turn / 2));
  }

  /**
   * 跑一局。policies 形如 { A: 'aggro', B: 'control' }。
   * logging=true 时返回的 state.log 可用于复盘/UI。
   */
  function runGame(cardDefs, deckA, deckB, seed, firstPlayer, policyA, policyB, logging) {
    firstPlayer = firstPlayer === 'B' ? 'B' : 'A';
    var policies = { A: policyA || 'aggro', B: policyB || 'control' };
    var state = Engine.createGame(cardDefs, deckA, deckB, seed, firstPlayer, { logging: !!logging });
    var guard = 0;
    while (!state.over && guard++ < RULES.MAX_TURNS) {
      AI.takeTurn(state, state.active, policies[state.active]);
    }
    if (!state.over) {
      state.over = true;
      state.winner = 'draw';
      if (state.logging) state.log.push({ turn: state.turn, type: 'gameOver', winner: 'draw', forced: true });
    }
    return state;
  }

  function summarizeGame(state) {
    return {
      seed: state.seed,
      firstPlayer: state.firstPlayer,
      winner: state.winner,
      rounds: roundsOf(state),
      halfTurns: state.turn,
      hp: { A: state.heroes.A.hp, B: state.heroes.B.hp },
      stats: state.stats,
      log: state.log
    };
  }

  function avg(arr) {
    if (!arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function quantile(sorted, p) {
    if (!sorted.length) return 0;
    var idx = (sorted.length - 1) * p;
    var lo = Math.floor(idx);
    var hi = Math.ceil(idx);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  /**
   * 蒙特卡洛：A/B 轮流先手（偶数局 A 先手，奇数局 B 先手）。
   * policies: { A: 'aggro', B: 'control' }
   */
  function runMonteCarlo(cardDefs, deckA, deckB, n, baseSeed, policies) {
    policies = policies || { A: 'aggro', B: 'control' };
    baseSeed = (baseSeed === undefined || baseSeed === null) ? 20261229 : (baseSeed >>> 0);

    var winsA = 0, winsB = 0, draws = 0;
    var firstWins = 0, firstGames = 0;
    var aFirstGames = 0, aFirstWins = 0, aSecondGames = 0, aSecondWins = 0;
    var rounds = [];
    var totals = {};
    SUM_KEYS.forEach(function (k) { totals[k] = { A: 0, B: 0 }; });
    var maxCardsDrawnInTurn = { A: 0, B: 0 };
    var maxCardsPlayedInTurn = { A: 0, B: 0 };
    var gamesWithDef = { A: {}, B: {} };
    var gamesWithFatigue = 0;
    var gamesWithBanker = 0;

    for (var i = 0; i < n; i++) {
      var firstPlayer = (i % 2 === 0) ? 'A' : 'B';
      var seed = (baseSeed + i) >>> 0;
      var state = runGame(cardDefs, deckA, deckB, seed, firstPlayer, policies.A, policies.B, false);
      var winner = state.winner;

      if (winner === 'A') winsA++; else if (winner === 'B') winsB++; else draws++;
      firstGames++;
      if (winner === firstPlayer) firstWins++;
      if (firstPlayer === 'A') {
        aFirstGames++;
        if (winner === 'A') aFirstWins++;
      } else {
        aSecondGames++;
        if (winner === 'A') aSecondWins++;
      }

      rounds.push(roundsOf(state));
      var st = state.stats;
      if (st.fatigueDamage.A + st.fatigueDamage.B > 0) gamesWithFatigue++;
      if (st.bankerCasts.A + st.bankerCasts.B > 0) gamesWithBanker++;

      ['A', 'B'].forEach(function (side) {
        for (var k = 0; k < SUM_KEYS.length; k++) {
          var key = SUM_KEYS[k];
          totals[key][side] += st[key][side];
        }
        if (st.maxCardsDrawnInTurn[side] > maxCardsDrawnInTurn[side]) maxCardsDrawnInTurn[side] = st.maxCardsDrawnInTurn[side];
        if (st.maxCardsPlayedInTurn[side] > maxCardsPlayedInTurn[side]) maxCardsPlayedInTurn[side] = st.maxCardsPlayedInTurn[side];
        for (var defId in st.playedDefs[side]) {
          if (Object.prototype.hasOwnProperty.call(st.playedDefs[side], defId) && st.playedDefs[side][defId] > 0) {
            gamesWithDef[side][defId] = (gamesWithDef[side][defId] || 0) + 1;
          }
        }
      });
    }

    var sortedRounds = rounds.slice().sort(function (a, b) { return a - b; });

    return {
      n: n,
      baseSeed: baseSeed,
      policies: { A: policies.A, B: policies.B },
      winsA: winsA, winsB: winsB, draws: draws,
      winRateA: winsA / n,
      winRateB: winsB / n,
      drawRate: draws / n,
      firstPlayerWinRate: firstGames ? firstWins / firstGames : 0,
      aFirstGames: aFirstGames, aFirstWins: aFirstWins,
      aFirstWinRate: aFirstGames ? aFirstWins / aFirstGames : 0,
      aSecondGames: aSecondGames, aSecondWins: aSecondWins,
      aSecondWinRate: aSecondGames ? aSecondWins / aSecondGames : 0,
      avgRounds: avg(rounds),
      p10Rounds: quantile(sortedRounds, 0.10),
      p50Rounds: quantile(sortedRounds, 0.50),
      p90Rounds: quantile(sortedRounds, 0.90),
      minRounds: sortedRounds.length ? sortedRounds[0] : 0,
      maxRounds: sortedRounds.length ? sortedRounds[sortedRounds.length - 1] : 0,
      rounds: rounds,
      totals: totals,
      energyUtilization: {
        A: totals.energyAvailable.A ? totals.energySpent.A / totals.energyAvailable.A : 0,
        B: totals.energyAvailable.B ? totals.energySpent.B / totals.energyAvailable.B : 0
      },
      maxCardsDrawnInTurn: maxCardsDrawnInTurn,
      maxCardsPlayedInTurn: maxCardsPlayedInTurn,
      gamesWithDef: gamesWithDef,
      gamesWithFatigue: gamesWithFatigue,
      gamesWithBanker: gamesWithBanker
    };
  }

  var API = {
    runGame: runGame,
    runMonteCarlo: runMonteCarlo,
    roundsOf: roundsOf,
    summarizeGame: summarizeGame
  };

  CCG.Sim = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
