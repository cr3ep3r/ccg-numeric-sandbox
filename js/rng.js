/*
 * rng.js — 种子随机（mulberry32）。同一 seed 产生同一序列，便于复现。
 * clone() 支持前瞻/搜索类 AI 在不污染真实对局随机流的前提下试走分支。
 */
(function (global) {
  'use strict';
  var CCG = global.CCG || (global.CCG = {});

  function make(a) {
    return {
      next: function () {
        a = (a + 0x6D2B79F5) | 0;
        var t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      int: function (n) {
        return Math.floor(this.next() * n);
      },
      shuffle: function (arr) {
        for (var i = arr.length - 1; i > 0; i--) {
          var j = this.int(i + 1);
          var tmp = arr[i];
          arr[i] = arr[j];
          arr[j] = tmp;
        }
        return arr;
      },
      clone: function () {
        return make(a);
      }
    };
  }

  function create(seed) {
    return make((seed >>> 0) || 0x9e3779b9);
  }

  var API = { create: create };
  CCG.RNG = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
