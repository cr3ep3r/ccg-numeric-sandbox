/*
 * charts.js — 轻量 SVG 图表，零第三方依赖。
 * 提供 drawXY（折线 + 散点）、barChart、histogramChart。
 */
(function (global) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs) {
    var e = document.createElementNS(NS, tag);
    if (attrs) {
      for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    }
    return e;
  }
  function clear(svg) { while (svg.firstChild) svg.removeChild(svg.firstChild); }

  function niceTicks(min, max, count) {
    if (!(max > min)) return [min];
    var span = max - min;
    var raw = span / Math.max(1, count);
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag;
    var step;
    if (norm <= 1) step = 1;
    else if (norm <= 2) step = 2;
    else if (norm <= 2.5) step = 2.5;
    else if (norm <= 5) step = 5;
    else step = 10;
    step *= mag;
    var start = Math.ceil(min / step) * step;
    var ticks = [];
    for (var v = start; v <= max + step * 1e-6; v += step) ticks.push(Math.round(v / step) * step);
    return ticks;
  }

  function textWidth(str, fontSize) {
    var w = 0;
    for (var i = 0; i < str.length; i++) w += /[\u4e00-\u9fa5]/.test(str.charAt(i)) ? fontSize : fontSize * 0.58;
    return w;
  }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /**
   * drawXY: 折线 + 散点
   * opts: { width,height, xDomain,yDomain, xLabel,yLabel, xFormat,yFormat,
   *         grid, series:[{name,color,width,dash,points:[{x,y}],showDots}],
   *         scatter:[{x,y,color,r,title,label,labelDx,labelDy,labelColor}],
   *         bands:[{axis:'y',from,to,color,label,labelColor}],
   *         markers:[{x,label}], legend:[{name,color,dash}] }
   */
  function drawXY(svg, opts) {
    clear(svg);
    var W = opts.width || 760;
    var H = opts.height || 360;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

    var m = Object.assign({ l: 56, r: 22, t: 30, b: 44 }, opts.margin || {});
    var pw = W - m.l - m.r;
    var ph = H - m.t - m.b;
    var xd = opts.xDomain;
    var yd = opts.yDomain;
    var i;

    function sx(x) { return m.l + ((x - xd[0]) / (xd[1] - xd[0])) * pw; }
    function sy(y) { return m.t + (1 - (y - yd[0]) / (yd[1] - yd[0])) * ph; }

    svg.appendChild(el('rect', { x: m.l, y: m.t, width: pw, height: ph, rx: 6, fill: 'rgba(255,255,255,0.015)' }));

    (opts.bands || []).forEach(function (b) {
      if (b.axis !== 'y') return;
      var top = sy(Math.min(b.to, yd[1]));
      var bot = sy(Math.max(b.from, yd[0]));
      if (bot <= top) return;
      svg.appendChild(el('rect', { x: m.l, y: top, width: pw, height: bot - top, fill: b.color || 'rgba(255,255,255,0.04)' }));
      if (b.label) {
        var bt = el('text', { x: m.l + 10, y: top + 16, fill: b.labelColor || '#7fe0b0', 'font-size': 11 });
        bt.textContent = b.label;
        svg.appendChild(bt);
      }
    });

    var yFmt = opts.yFormat || function (v) { return v; };
    niceTicks(yd[0], yd[1], opts.yTickCount || 5).forEach(function (v) {
      var y = sy(v);
      svg.appendChild(el('line', { x1: m.l, y1: y, x2: m.l + pw, y2: y, stroke: 'rgba(255,255,255,0.06)', 'stroke-width': 1 }));
      var t = el('text', { x: m.l - 10, y: y + 4, fill: '#7d8899', 'font-size': 11, 'text-anchor': 'end' });
      t.textContent = yFmt(v);
      svg.appendChild(t);
    });

    var xFmt = opts.xFormat || function (v) { return v; };
    niceTicks(xd[0], xd[1], opts.xTickCount || 6).forEach(function (v) {
      var x = sx(v);
      svg.appendChild(el('line', { x1: x, y1: m.t, x2: x, y2: m.t + ph, stroke: 'rgba(255,255,255,0.04)', 'stroke-width': 1 }));
      var t = el('text', { x: x, y: m.t + ph + 18, fill: '#7d8899', 'font-size': 11, 'text-anchor': 'middle' });
      t.textContent = xFmt(v);
      svg.appendChild(t);
    });

    if (opts.xLabel) {
      var xl = el('text', { x: m.l + pw / 2, y: H - 6, fill: '#8e9aad', 'font-size': 12, 'text-anchor': 'middle' });
      xl.textContent = opts.xLabel;
      svg.appendChild(xl);
    }
    if (opts.yLabel) {
      var cy = m.t + ph / 2;
      var yl = el('text', { x: 15, y: cy, fill: '#8e9aad', 'font-size': 12, 'text-anchor': 'middle', transform: 'rotate(-90 15 ' + cy + ')' });
      yl.textContent = opts.yLabel;
      svg.appendChild(yl);
    }

    // 折线
    (opts.series || []).forEach(function (s) {
      var pts = (s.points || []).filter(function (p) { return isFinite(p.y); });
      if (!pts.length) return;
      var d = pts.map(function (p, idx) {
        return (idx ? 'L' : 'M') + sx(p.x).toFixed(2) + ',' + sy(clamp(p.y, yd[0], yd[1])).toFixed(2);
      }).join(' ');
      svg.appendChild(el('path', {
        d: d, fill: 'none', stroke: s.color, 'stroke-width': s.width || 2.2,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': s.dash || 'none'
      }));
      if (s.showDots) {
        pts.forEach(function (p) {
          var c = el('circle', { cx: sx(p.x), cy: sy(clamp(p.y, yd[0], yd[1])), r: s.dotRadius || 3, fill: s.color });
          if (p.title) {
            var ti = el('title');
            ti.textContent = p.title;
            c.appendChild(ti);
          }
          svg.appendChild(c);
        });
      }
    });

    // 散点
    (opts.scatter || []).forEach(function (p) {
      var c = el('circle', {
        cx: sx(p.x), cy: sy(clamp(p.y, yd[0], yd[1])), r: p.r || 4.5,
        fill: p.color || '#4cc9f0', stroke: 'rgba(10,14,22,0.9)', 'stroke-width': 1.5
      });
      var ti = el('title');
      ti.textContent = p.title || '';
      c.appendChild(ti);
      svg.appendChild(c);
      if (p.label) {
        var lb = el('text', {
          x: sx(p.x) + (p.labelDx === undefined ? 7 : p.labelDx),
          y: sy(clamp(p.y, yd[0], yd[1])) + (p.labelDy === undefined ? -6 : p.labelDy),
          fill: p.labelColor || p.color || '#c9d2e0', 'font-size': p.labelSize || 10
        });
        lb.textContent = p.label;
        svg.appendChild(lb);
      }
    });

    // 标记线
    (opts.markers || []).forEach(function (mk) {
      var x = sx(mk.x);
      svg.appendChild(el('line', { x1: x, y1: m.t, x2: x, y2: m.t + ph, stroke: 'rgba(255,255,255,0.22)', 'stroke-width': 1, 'stroke-dasharray': '4 4' }));
      if (mk.label) {
        var nearRight = x > m.l + pw - 100;
        var t = el('text', { x: nearRight ? x - 6 : x + 6, y: m.t + 13, fill: '#c9d2e0', 'font-size': 10.5, 'text-anchor': nearRight ? 'end' : 'start' });
        t.textContent = mk.label;
        svg.appendChild(t);
      }
    });

    // 图例
    var lx = m.l;
    (opts.legend || []).forEach(function (item) {
      svg.appendChild(el('rect', { x: lx, y: 9, width: 10, height: 10, rx: 2, fill: item.color, opacity: item.dash && item.dash !== 'none' ? 0.65 : 1 }));
      var t = el('text', { x: lx + 15, y: 18, fill: '#9aa6b8', 'font-size': 11 });
      t.textContent = item.name;
      svg.appendChild(t);
      lx += 15 + textWidth(item.name, 11) + 18;
    });
  }

  /**
   * barChart: 垂直柱状图
   * opts: { categories:[string], values:[number], color:'#f0b35a', colors:[...], width,height,
   *         xLabel, yLabel, yMax, format, valueLabels:true }
   */
  function barChart(svg, opts) {
    clear(svg);
    var W = opts.width || 380;
    var H = opts.height || 220;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    var m = Object.assign({ l: 36, r: 12, t: 22, b: 38 }, opts.margin || {});
    var pw = W - m.l - m.r, ph = H - m.t - m.b;
    var vals = opts.values || [];
    var cats = opts.categories || [];
    var maxV = opts.yMax !== undefined ? opts.yMax : Math.max.apply(null, vals.concat([1]));
    var i;

    var yTicks = niceTicks(0, maxV, 4);
    yTicks.forEach(function (v) {
      var y = m.t + ph - (v / maxV) * ph;
      svg.appendChild(el('line', { x1: m.l, y1: y, x2: m.l + pw, y2: y, stroke: 'rgba(255,255,255,0.06)' }));
      var t = el('text', { x: m.l - 8, y: y + 4, fill: '#7d8899', 'font-size': 10, 'text-anchor': 'end' });
      t.textContent = (opts.format || function (x) { return x; })(v);
      svg.appendChild(t);
    });

    var n = vals.length || 1;
    var bw = pw / n;
    vals.forEach(function (v, idx) {
      var h = Math.max(0, (v / maxV) * ph);
      var x = m.l + idx * bw + bw * 0.16;
      var y = m.t + ph - h;
      var color = opts.colors ? opts.colors[idx] : (opts.color || '#f0b35a');
      var bar = el('rect', { x: x, y: y, width: bw * 0.68, height: h, rx: 3, fill: color, opacity: 0.88 });
      svg.appendChild(bar);
      var t = el('text', { x: x + bw * 0.34, y: m.t + ph + 15, fill: '#8e9aad', 'font-size': 10.5, 'text-anchor': 'middle' });
      t.textContent = cats[idx] === undefined ? idx : cats[idx];
      svg.appendChild(t);
      if (opts.valueLabels !== false && v > 0) {
        var vl = el('text', { x: x + bw * 0.34, y: y - 4, fill: '#c9d2e0', 'font-size': 10, 'text-anchor': 'middle' });
        vl.textContent = (opts.format || function (x) { return x; })(v);
        svg.appendChild(vl);
      }
    });

    if (opts.xLabel) {
      var xl = el('text', { x: m.l + pw / 2, y: H - 5, fill: '#8e9aad', 'font-size': 11, 'text-anchor': 'middle' });
      xl.textContent = opts.xLabel;
      svg.appendChild(xl);
    }
    if (opts.yLabel) {
      var cy = m.t + ph / 2;
      var yl = el('text', { x: 11, y: cy, fill: '#8e9aad', 'font-size': 11, 'text-anchor': 'middle', transform: 'rotate(-90 11 ' + cy + ')' });
      yl.textContent = opts.yLabel;
      svg.appendChild(yl);
    }
  }

  /**
   * histogramChart: 数值分布直方图
   */
  function histogramChart(svg, values, opts) {
    opts = opts || {};
    clear(svg);
    var W = opts.width || 760;
    var H = opts.height || 250;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    var m = Object.assign({ l: 52, r: 18, t: 28, b: 38 }, opts.margin || {});
    var pw = W - m.l - m.r, ph = H - m.t - m.b;
    var vals = values.filter(function (v) { return isFinite(v); });
    if (!vals.length) return;

    var lo = Math.min.apply(null, vals);
    var hi = Math.max.apply(null, vals);
    if (hi === lo) hi = lo + 1;
    var bins = opts.bins || 12;
    var step = (hi - lo) / bins;
    var counts = new Array(bins).fill(0);
    vals.forEach(function (v) {
      var idx = Math.floor((v - lo) / step);
      if (idx >= bins) idx = bins - 1;
      if (idx < 0) idx = 0;
      counts[idx]++;
    });
    var maxC = Math.max.apply(null, counts.concat([1]));

    function sx(x) { return m.l + ((x - lo) / (hi - lo)) * pw; }
    function sy(y) { return m.t + (1 - y / maxC) * ph; }

    niceTicks(0, maxC, 4).forEach(function (v) {
      var y = sy(v);
      svg.appendChild(el('line', { x1: m.l, y1: y, x2: m.l + pw, y2: y, stroke: 'rgba(255,255,255,0.06)' }));
      var t = el('text', { x: m.l - 8, y: y + 4, fill: '#7d8899', 'font-size': 10, 'text-anchor': 'end' });
      t.textContent = Math.round(v);
      svg.appendChild(t);
    });

    var bw = pw / bins;
    counts.forEach(function (c, i) {
      if (c <= 0) return;
      var h = (c / maxC) * ph;
      var x = m.l + i * bw + bw * 0.12;
      var y = m.t + ph - h;
      var bar = el('rect', { x: x, y: y, width: bw * 0.76, height: h, rx: 3, fill: opts.color || '#f0b35a', opacity: 0.86 });
      var ti = el('title');
      ti.textContent = (lo + i * step).toFixed(1) + '–' + (lo + (i + 1) * step).toFixed(1) + ' 回合：' + c + ' 局';
      bar.appendChild(ti);
      svg.appendChild(bar);
    });

    niceTicks(lo, hi, 6).forEach(function (v) {
      var x = sx(v);
      svg.appendChild(el('line', { x1: x, y1: m.t, x2: x, y2: m.t + ph, stroke: 'rgba(255,255,255,0.04)' }));
      var t = el('text', { x: x, y: m.t + ph + 16, fill: '#7d8899', 'font-size': 10.5, 'text-anchor': 'middle' });
      t.textContent = opts.xFormat ? opts.xFormat(v) : v;
      svg.appendChild(t);
    });

    var sum = vals.reduce(function (s, v) { return s + v; }, 0);
    var mean = sum / vals.length;
    var mx = sx(mean);
    svg.appendChild(el('line', { x1: mx, y1: m.t, x2: mx, y2: m.t + ph, stroke: '#4cc9f0', 'stroke-width': 2, 'stroke-dasharray': '5 4' }));
    var mt = el('text', { x: mx > m.l + pw - 90 ? mx - 6 : mx + 6, y: m.t + 12, fill: '#4cc9f0', 'font-size': 10.5, 'text-anchor': mx > m.l + pw - 90 ? 'end' : 'start' });
    mt.textContent = '均值 ' + mean.toFixed(2);
    svg.appendChild(mt);

    if (opts.xLabel) {
      var xl = el('text', { x: m.l + pw / 2, y: H - 5, fill: '#8e9aad', 'font-size': 11, 'text-anchor': 'middle' });
      xl.textContent = opts.xLabel;
      svg.appendChild(xl);
    }
    if (opts.yLabel) {
      var cy = m.t + ph / 2;
      var yl = el('text', { x: 12, y: cy, fill: '#8e9aad', 'font-size': 11, 'text-anchor': 'middle', transform: 'rotate(-90 12 ' + cy + ')' });
      yl.textContent = opts.yLabel;
      svg.appendChild(yl);
    }
  }

  var CCG = global.CCG || (global.CCG = {});
  CCG.Charts = { drawXY: drawXY, barChart: barChart, histogramChart: histogramChart };
  global.Charts = CCG.Charts;
})(typeof window !== 'undefined' ? window : globalThis);
