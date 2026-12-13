// usage-fields.js — derived fields from one claude.ai /usage payload, shared by
// Node (lib.js flatten, at import) and the public dashboard.html (loaded as a
// plain <script>, where it sets window.usageFields and back-fills rows imported
// before these fields existed, from the raw payload every row keeps).
// One implementation so the log and the page can't disagree.
// Plain ES2019, no requires.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.usageFields = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

  // The model-scoped weekly limit. Since late 2026 claude.ai reports it in
  // limits[] (kind "weekly_scoped", scope.model.display_name, e.g. "Fable") and
  // leaves seven_day_sonnet null; older payloads only have seven_day_sonnet.
  function weeklyScoped(u) {
    const lim = Array.isArray(u.limits) ? u.limits.find((l) => l && l.kind === 'weekly_scoped') : null;
    if (lim) {
      const model = lim.scope && lim.scope.model ? lim.scope.model.display_name || lim.scope.model.id : null;
      return {
        weekly_scoped_pct: num(lim.percent_precise) != null ? lim.percent_precise : num(lim.percent),
        weekly_scoped_resets_at: lim.resets_at || null,
        weekly_scoped_model: model || null,
      };
    }
    if (u.seven_day_sonnet) {
      return {
        weekly_scoped_pct: num(u.seven_day_sonnet.utilization),
        weekly_scoped_resets_at: u.seven_day_sonnet.resets_at || null,
        weekly_scoped_model: 'Sonnet',
      };
    }
    return { weekly_scoped_pct: null, weekly_scoped_resets_at: null, weekly_scoped_model: null };
  }

  // Weekly use split by product (seven_day_breakdown.rows: claude_code, chat,
  // cowork, other, and any product added later, e.g. Claude Duet).
  // wk_<key>_pct = that product's share of the whole weekly limit;
  // wk_<key>_share = its share of this week's use. Keys are sanitized so a
  // payload can't invent arbitrary field names.
  function weeklyByProduct(u) {
    const out = {};
    const labels = {};
    const rows = u.seven_day_breakdown && Array.isArray(u.seven_day_breakdown.rows) ? u.seven_day_breakdown.rows : [];
    for (const r of rows) {
      const key = String((r && r.key) || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
      if (!key) continue;
      out[`wk_${key}_pct`] = num(r.percent_of_limit);
      out[`wk_${key}_share`] = num(r.percent);
      labels[key] = typeof r.display_name === 'string' ? r.display_name.slice(0, 60) : key;
    }
    return { fields: out, labels };
  }

  // The Claude Duet thank-you credit (internal key "maple_sundial"; identified
  // 2026-12-12 against the usage page: a weekly dollar credit with a 24-hour cap
  // and an end date, which most work draws on before plan limits). If the key is
  // renamed, fall back to the one top-level object with that shape.
  const DUET_KEY = 'maple_sundial';
  function isCreditShape(o) {
    return o && typeof o === 'object' && num(o.limit_dollars) != null && 'daily_limit_dollars' in o && 'ends_at' in o;
  }
  function duetCredit(u) {
    let c = isCreditShape(u[DUET_KEY]) ? u[DUET_KEY] : null;
    if (!c) {
      const found = Object.keys(u).filter((k) => isCreditShape(u[k]));
      if (found.length === 1) c = u[found[0]];
    }
    if (!c) {
      return {
        duet_credit_used_usd: null, duet_credit_limit_usd: null, duet_credit_pct: null,
        duet_credit_resets_at: null, duet_credit_daily_limit_usd: null,
        duet_credit_daily_remaining_usd: null, duet_credit_ends_at: null,
      };
    }
    return {
      duet_credit_used_usd: num(c.used_dollars),
      duet_credit_limit_usd: num(c.limit_dollars),
      duet_credit_pct: num(c.utilization),
      duet_credit_resets_at: c.resets_at || null,
      duet_credit_daily_limit_usd: num(c.daily_limit_dollars),
      duet_credit_daily_remaining_usd: num(c.daily_remaining_dollars),
      duet_credit_ends_at: c.ends_at || null,
    };
  }

  function derive(u) {
    u = u || {};
    const p = weeklyByProduct(u);
    return Object.assign({}, weeklyScoped(u), duetCredit(u), p.fields, { weekly_products: p.labels });
  }

  // Dashboard: fill in derived fields on rows imported before they existed.
  // Never overwrites a value the row already has.
  function backfill(row) {
    if (!row || !row.raw) return row;
    const d = derive(row.raw);
    for (const k of Object.keys(d)) if (!(k in row)) row[k] = d[k];
    return row;
  }

  return { DUET_KEY, weeklyScoped, weeklyByProduct, duetCredit, derive, backfill };
}));
