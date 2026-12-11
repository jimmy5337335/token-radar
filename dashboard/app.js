// Token Launch Radar dashboard. Static page, no network: everything renders from window.RADAR
// (data.js, written by main.ts from the sealed snapshot). The model sandbox re-prices the board in
// the page from each row's stored factors; the shipped board.json keeps the neutral settings.
(function () {
  'use strict';
  var R = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var usd = function (n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + n;
  };
  var pct = function (n) { return n == null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%'; };

  var state = {
    mult: 1, mom: 1, mat: 1,
    search: '', cat: '', chain: '', sort: 'implied', watchOnly: false,
    pins: {}, detail: null
  };

  function repriced(row) {
    var m = row.model;
    var momentum = 1 + (m.momentum_multiplier - 1) * state.mom;
    var maturity = 0.55 + (m.maturity_multiplier - 0.55) * state.mat;
    var implied = Math.max(1, Math.round(row.tvl_usd * m.peer_multiple * state.mult * momentum * maturity * m.breadth_multiplier * m.launch_prior));
    var ratio = implied / row.implied_value_usd;
    return {
      implied: implied,
      low: Math.max(1, Math.round(row.value_band_usd.low * ratio)),
      high: Math.max(2, Math.round(row.value_band_usd.high * ratio)),
      momentum: momentum, maturity: maturity
    };
  }

  function view() {
    var rows = R.rows.map(function (r) {
      var p = repriced(r);
      return { r: r, implied: p.implied, low: p.low, high: p.high, momentum: p.momentum, maturity: p.maturity };
    });
    rows.sort(function (a, b) { return b.implied - a.implied || (a.r.slug < b.r.slug ? -1 : 1); });
    rows.forEach(function (v, i) { v.liveRank = i + 1; });
    var out = rows.filter(function (v) {
      var r = v.r;
      if (state.watchOnly && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.search) {
        var q = state.search.toLowerCase();
        if ((r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = {
      implied: function (v) { return -v.implied; },
      tvl: function (v) { return -v.r.tvl_usd; },
      momentum: function (v) { return -(v.r.change_7d == null ? -999 : v.r.change_7d); },
      confidence: function (v) { return -v.r.confidence; }
    }[state.sort];
    out.sort(function (a, b) { return key(a) - key(b) || a.liveRank - b.liveRank; });
    return { all: rows, shown: out };
  }

  function bandHtml(v, maxHigh) {
    var left = Math.max(0, (v.low / maxHigh) * 100);
    var width = Math.max(1.5, ((v.high - v.low) / maxHigh) * 100);
    var dot = Math.min(99, (v.implied / maxHigh) * 100);
    return '<div class="band"><i style="left:' + left + '%;width:' + width + '%"></i><b style="left:' + dot + '%"></b></div>' +
      '<div class="bandlab">' + usd(v.low) + ' – ' + usd(v.high) + '</div>';
  }

  function renderBoard() {
    var v = view();
    var maxHigh = v.shown.reduce(function (m, x) { return Math.max(m, x.high); }, 1);
    var html = v.shown.map(function (x) {
      var r = x.r;
      var chg = r.change_7d == null ? '—' : '<span class="' + (r.change_7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</span>';
      var badge = r.watchlist ? '<span class="wbadge">WATCHLIST</span>' : '<span class="early">EARLY</span>';
      var pinned = state.pins[r.slug] ? ' on' : '';
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num rank">' + x.liveRank + '</td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + badge + '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="chains">' + esc(r.chains.join(', ') || '—') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '<td class="num implied">' + usd(x.implied) + '</td>' +
        '<td>' + bandHtml(x, maxHigh) + '</td>' +
        '<td class="num"><span class="conf">' + r.confidence + '</span></td>' +
        '<td><button type="button" class="pin' + pinned + '" data-pin="' + esc(r.slug) + '" title="Pin for comparison">' + (state.pins[r.slug] ? 'Pinned' : 'Pin') + '</button></td>' +
        '</tr>';
    }).join('');
    $('rows').innerHTML = html;
    $('empty').hidden = v.shown.length > 0;
    $('f-count').textContent = v.shown.length + ' of ' + R.board_size + ' protocols';
    renderCompare(v.all);
    if (state.detail) renderDetail(state.detail, v.all);
  }

  function renderCompare(all) {
    var pinned = all.filter(function (v) { return state.pins[v.r.slug]; });
    $('compare').hidden = pinned.length === 0;
    $('compare-grid').innerHTML = pinned.map(function (v) {
      var r = v.r;
      return '<div class="cmp"><h3>#' + v.liveRank + ' ' + esc(r.name) + '</h3><dl>' +
        '<dt>Implied value</dt><dd>' + usd(v.implied) + '</dd>' +
        '<dt>Band</dt><dd>' + usd(v.low) + ' – ' + usd(v.high) + '</dd>' +
        '<dt>TVL</dt><dd>' + usd(r.tvl_usd) + '</dd>' +
        '<dt>7-day</dt><dd>' + pct(r.change_7d) + '</dd>' +
        '<dt>Peer multiple</dt><dd>' + r.model.peer_multiple.toFixed(2) + 'x (' + r.model.peer_count + ' peers)</dd>' +
        '<dt>Confidence</dt><dd>' + r.confidence + '/100</dd>' +
        '<dt>Chains</dt><dd>' + esc(r.chains.join(', ') || '—') + '</dd>' +
        '</dl></div>';
    }).join('');
  }

  function fbar(label, value, max, text) {
    var w = Math.max(2, Math.min(100, (value / max) * 100));
    return '<div class="fbar"><span>' + label + '</span><span class="track"><span class="fill" style="width:' + w + '%"></span></span><span class="fv">' + text + '</span></div>';
  }

  function renderDetail(slug, all) {
    var v = null;
    for (var i = 0; i < all.length; i++) if (all[i].r.slug === slug) v = all[i];
    if (!v) return;
    var r = v.r;
    var peers = R.live.filter(function (l) { return l.category === r.category; }).slice(0, 5);
    var peerHtml = peers.length
      ? peers.map(function (l) { return '<div class="live"><b>' + esc(l.name) + '</b><span>mcap ' + usd(l.mcap_usd) + ' · TVL ' + usd(l.tvl_usd) + ' · </span><span class="ratio">' + (l.mcap_tvl == null ? '—' : l.mcap_tvl.toFixed(2) + 'x') + '</span></div>'; }).join('')
      : '<p class="note">No live-token peer in this category in the snapshot; the global median multiple prices this row.</p>';
    $('drawer-body').innerHTML =
      '<h2>' + esc(r.name) + '</h2><div class="dslug">' + esc(r.slug) + ' · rank #' + v.liveRank + ' of ' + R.board_size + (r.watchlist ? ' · watchlist' : ' · early radar') + '</div>' +
      '<div class="bigval">' + usd(v.implied) + '</div>' +
      '<div class="note">implied launch value · band ' + usd(v.low) + ' – ' + usd(v.high) + ' · confidence ' + r.confidence + '/100</div>' +
      '<div class="dgrid">' +
      '<div class="dcell"><div class="k">TVL</div><div class="v">' + usd(r.tvl_usd) + '</div></div>' +
      '<div class="dcell"><div class="k">7-day change</div><div class="v">' + pct(r.change_7d) + '</div></div>' +
      '<div class="dcell"><div class="k">Category</div><div class="v">' + esc(r.category || '—') + '</div></div>' +
      '<div class="dcell"><div class="k">Tracked since</div><div class="v">' + esc(r.listed_at || 'unknown') + (r.age_days == null ? '' : ' (' + r.age_days + 'd)') + '</div></div>' +
      '<div class="dcell"><div class="k">Chains</div><div class="v" style="font-size:13px">' + esc(r.chains.join(', ') || '—') + '</div></div>' +
      '<div class="dcell"><div class="k">Token status</div><div class="v">Pre-token</div></div>' +
      '</div>' +
      '<h3 class="sec">Why this rank</h3><div class="why">' + esc(r.why) + '</div>' +
      '<h3 class="sec">Factor breakdown</h3>' +
      fbar('Peer multiple', r.model.peer_multiple, 3, r.model.peer_multiple.toFixed(2) + 'x') +
      fbar('Momentum', v.momentum, 1.6, 'x' + v.momentum.toFixed(2)) +
      fbar('Maturity', v.maturity, 1.2, 'x' + v.maturity.toFixed(2)) +
      fbar('Breadth', r.model.breadth_multiplier, 1.2, 'x' + r.model.breadth_multiplier.toFixed(2)) +
      fbar('Launch prior', r.model.launch_prior, 1.3, 'x' + r.model.launch_prior.toFixed(2)) +
      '<h3 class="sec">Farm plan</h3><ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<div class="risk"><strong>Risk.</strong> Points can be diluted, snapshots can exclude late wallets, and a token may never launch. Size the position as money you can leave deployed for the full hold, and verify every link on the protocol\u2019s own channels before signing anything.</div>' +
      '<h3 class="sec">Live peers pricing this row</h3><div class="live-grid">' + peerHtml + '</div>';
    $('drawer').hidden = false;
    $('drawer-backdrop').hidden = false;
  }

  function openDetail(slug) {
    state.detail = slug;
    renderDetail(slug, view().all);
  }
  function closeDetail() {
    state.detail = null;
    $('drawer').hidden = true;
    $('drawer-backdrop').hidden = true;
  }

  function init() {
    $('meta').innerHTML = 'Snapshot <b>' + esc(R.as_of) + '</b><br>Watchlist floor <b>' + usd(R.floor_usd) + '</b> TVL<br>Model <b>' + esc(R.model_version) + '</b>';
    $('model-version').textContent = R.model_version;
    var top = R.rows[0];
    $('stats').innerHTML = [
      ['Board size', R.board_size, R.watchlist_size + ' watchlist + ' + R.early_size + ' early'],
      ['Top implied value', usd(top.implied_value_usd), top.name],
      ['Global peer multiple', R.global_peer_multiple.toFixed(2) + 'x', 'median mcap/TVL of live tokens'],
      ['Median confidence', median(R.rows.map(function (r) { return r.confidence; })) + '/100', 'evidence behind each row']
    ].map(function (s) { return '<div class="stat"><div class="k">' + s[0] + '</div><div class="v">' + s[1] + '</div><div class="d">' + esc(s[2]) + '</div></div>'; }).join('');
    $('m-coverage').textContent = 'The board ranks ' + R.board_size + ' pre-token protocols: all ' + R.watchlist_size + ' watchlist protocols at or above the ' + usd(R.floor_usd) + ' floor, plus ' + R.early_size + ' earlier ones below it, chosen by TVL. The snapshot holds ' + R.live_size + ' live-token references beside them.';
    $('foot-source').textContent = 'Data: ' + R.source + '.';
    $('live').innerHTML = R.live.map(function (l) {
      return '<div class="live"><b>' + esc(l.name) + '</b><span>' + esc(l.category || '—') + ' · mcap ' + usd(l.mcap_usd) + ' · TVL ' + usd(l.tvl_usd) + '<br>mcap/TVL </span><span class="ratio">' + (l.mcap_tvl == null ? '—' : l.mcap_tvl.toFixed(2) + 'x') + '</span></div>';
    }).join('');

    var cats = {}, chains = {};
    R.rows.forEach(function (r) {
      if (r.category) cats[r.category] = 1;
      r.chains.forEach(function (c) { chains[c] = 1; });
    });
    Object.keys(cats).sort().forEach(function (c) { $('f-cat').insertAdjacentHTML('beforeend', '<option>' + esc(c) + '</option>'); });
    Object.keys(chains).sort().forEach(function (c) { $('f-chain').insertAdjacentHTML('beforeend', '<option>' + esc(c) + '</option>'); });

    // Deep links for captures and sharing: #detail/<slug> opens a protocol; #filtered?cat=Dexs applies filters.
    var hash = location.hash || '';
    var dm = hash.match(/^#detail\/([a-z0-9-]+)/i);
    if (dm) state.detail = dm[1];
    if (hash.indexOf('#filtered') === 0) {
      var q = new URLSearchParams(hash.slice(hash.indexOf('?') + 1));
      if (q.get('cat')) { state.cat = q.get('cat'); $('f-cat').value = state.cat; }
      if (q.get('chain')) { state.chain = q.get('chain'); $('f-chain').value = state.chain; }
      if (q.get('watch') === '1') { state.watchOnly = true; $('f-watch').checked = true; }
    }

    $('f-search').addEventListener('input', function (e) { state.search = e.target.value; renderBoard(); });
    $('f-cat').addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
    $('f-chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
    $('f-sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
    $('f-watch').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
    $('rows').addEventListener('click', function (e) {
      var pin = e.target.closest('[data-pin]');
      if (pin) {
        var slug = pin.getAttribute('data-pin');
        if (state.pins[slug]) delete state.pins[slug]; else state.pins[slug] = 1;
        renderBoard();
        return;
      }
      var tr = e.target.closest('tr[data-slug]');
      if (tr) openDetail(tr.getAttribute('data-slug'));
    });
    $('compare-clear').addEventListener('click', function () { state.pins = {}; renderBoard(); });
    $('drawer-close').addEventListener('click', closeDetail);
    $('drawer-backdrop').addEventListener('click', closeDetail);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

    var slider = function (id, out, key) {
      $(id).addEventListener('input', function (e) {
        state[key] = e.target.value / 100;
        $(out).textContent = state[key].toFixed(2);
        renderBoard();
      });
    };
    slider('s-mult', 'o-mult', 'mult');
    slider('s-mom', 'o-mom', 'mom');
    slider('s-mat', 'o-mat', 'mat');
    $('s-reset').addEventListener('click', function () {
      state.mult = state.mom = state.mat = 1;
      ['s-mult', 's-mom', 's-mat'].forEach(function (id) { $(id).value = 100; });
      ['o-mult', 'o-mom', 'o-mat'].forEach(function (id) { $(id).textContent = '1.00'; });
      renderBoard();
    });

    renderBoard();
  }

  function median(a) {
    var s = a.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }

  init();
})();
