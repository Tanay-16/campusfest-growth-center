/* CampusFest Growth Center — metrics engine.
   Pure functions over the source pack + user edits. No DOM. Runs in the browser and in Node (tests). */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const endOf = d => d + ' 23:59:59';
  const toDate = s => new Date(s.slice(0, 10) + 'T00:00:00Z');
  const ymd = dt => dt.toISOString().slice(0, 10);
  const addDays = (d, n) => ymd(new Date(toDate(d).getTime() + n * DAY));
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);
  const rows = t => t.rows.map(r => Object.fromEntries(t.cols.map((c, i) => [c, r[i]])));
  const div = (a, b) => (b ? a / b : null);
  const sum = (arr, f) => arr.reduce((s, x) => s + (f ? f(x) : x), 0);
  const weekStart = d => { const dt = toDate(d); const wd = (dt.getUTCDay() + 6) % 7; return ymd(new Date(dt - wd * DAY)); };

  const DEFAULT_ASSUMPTIONS = {
    show_confirmed_engaged: 0.82, // confirmed + downloaded brochure or asked a question (CampusFest 2025: 80-82%)
    show_confirmed_other: 0.68,   // confirmed, no engagement signal (CampusFest 2025: 67-70%; free-event benchmark ~72%)
    show_interested: 0.5,   // registration still "interested"
    show_waitlisted: 0.0,   // waitlisted are not admitted unless released
    walkin_share: 0.06,     // walk-ins as share of total visitors (2025: 125 / 2,050)
    marginal_efficiency: 0.8 // extra budget buys visitors at 80% of the observed average efficiency
  };

  /* ---------- 1. index the immutable source pack once ---------- */
  function prepare(src) {
    const dedup = (list, key) => {
      const seen = new Set(); let dupes = 0; const out = [];
      for (const r of list) { if (seen.has(r[key])) { dupes++; continue; } seen.add(r[key]); out.push(r); }
      return { out, dupes };
    };
    const daily = dedup(rows(src.daily), 'id');
    const hist = dedup(rows(src.history), 'id');
    const chk = dedup(rows(src.checkins), 'id');
    const inter = dedup(rows(src.interactions), 'id');
    const people = rows(src.people);
    const regs = rows(src.registrations);
    const personById = new Map(people.map(p => [p.id, p]));
    const regById = new Map(regs.map(r => [r.id, r]));
    const histByReg = new Map();
    for (const h of hist.out) { if (!histByReg.has(h.rid)) histByReg.set(h.rid, []); histByReg.get(h.rid).push(h); }
    for (const l of histByReg.values()) l.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1));
    return {
      meta: src.meta,
      targets: src.targets.map(t => ({ id: 'TV' + t[0].slice(0, 10), effective_at: t[0], people_goal: t[1], registration_goal: t[2], visitor_goal: t[3], budget: t[4], version: t[5], source: 'dataset' })),
      campaigns: src.campaigns.map(c => ({ ...c, status: 'active', planned_budget: null, notes: '', source: 'dataset' })),
      daily: daily.out.map(d => ({ ...d, source: 'dataset' })),
      people, personById, regs, regById, hist: hist.out, histByReg, checkins: chk.out, interactions: inter.out,
      quality: { duplicate_daily_rows: daily.dupes, duplicate_history_rows: hist.dupes, duplicate_checkin_rows: chk.dupes, duplicate_interaction_rows: inter.dupes }
    };
  }

  /* ---------- 2. apply user edits (persisted overlays) ---------- */
  function applyEdits(base, edits) {
    edits = edits || {};
    const ce = edits.campaigns || {}, de = edits.daily || {}, te = edits.targets || {};
    const campaigns = base.campaigns.map(c => ce[c.id] ? { ...c, ...ce[c.id].fields, edited: true } : c);
    for (const [id, e] of Object.entries(ce)) if (e.isNew && !campaigns.find(c => c.id === id)) campaigns.push({ id, channel: 'other', audience: '', objective: '', owner_id: '', owner: '', created: e.created || '', start: '', end: '', status: 'active', planned_budget: null, notes: '', source: 'user', ...e.fields });
    const daily = [];
    for (const d of base.daily) { const e = de[d.id]; if (e && e.deleted) continue; daily.push(e ? { ...d, ...e.row, edited: true } : d); }
    for (const [id, e] of Object.entries(de)) if (e.isNew && !e.deleted) daily.push({ id, platform: 'manual entry', source: 'user', ...e.row });
    let targets = base.targets.map(t => te[t.id] ? { ...t, ...te[t.id].fields, edited: true } : t);
    for (const [id, e] of Object.entries(te)) if (e.isNew) targets.push({ id, source: 'user', ...e.fields });
    targets = targets.filter(t => !(te[t.id] && te[t.id].deleted)).sort((a, b) => (a.effective_at < b.effective_at ? -1 : 1));
    const assumptions = { ...DEFAULT_ASSUMPTIONS, ...(edits.assumptions || {}) };
    return { ...base, campaigns, daily, targets, assumptions, editCount: Object.keys(ce).length + Object.keys(de).length + Object.keys(te).length };
  }

  /* ---------- 3. snapshot metrics as of the end of a day (IST) ---------- */
  function compute(ds, asOf) {
    const end = endOf(asOf);
    const meta = ds.meta;
    const cmap = new Map(ds.campaigns.map(c => [c.id, c]));
    const blank = () => ({ expected: 0, spend: 0, impr: 0, clicks: 0, reach: 0, sessions: 0, starts: 0, leads: 0, regs: 0, interested: 0, confirmed: 0, cancelled: 0, waitlisted: 0, visitors: 0, engaged: 0, optouts: 0, brochure: 0, questions: 0, nurture_sent: 0 });
    const A0 = ds.assumptions; let expectedTotal = 0;
    const by = new Map(ds.campaigns.map(c => [c.id, blank()]));
    const get = cid => { if (!by.has(cid)) by.set(cid, blank()); return by.get(cid); };

    for (const d of ds.daily) if (d.date <= asOf) { const m = get(d.cid); m.spend += +d.spend || 0; m.impr += +d.impr || 0; m.clicks += +d.clicks || 0; m.reach += +d.reach || 0; m.sessions += +d.sessions || 0; m.starts += +d.starts || 0; }

    const isExt = pid => { const p = ds.personById.get(pid); return p && p.type === 'external'; };
    let leadsTotal = 0, walkinPeople = 0; const typeCounts = {};
    for (const p of ds.people) {
      if (p.first_seen > end) continue;
      typeCounts[p.type] = (typeCounts[p.type] || 0) + 1;
      if (p.type !== 'external') continue;
      leadsTotal++;
      if (p.cid) get(p.cid).leads++; else walkinPeople++;
    }

    const engagedSet = new Set(), optSet = new Set(), broSet = new Set(), qSet = new Set(), nurSet = new Set();
    for (const i of ds.interactions) {
      if (i.ts > end || !isExt(i.pid)) continue;
      if (i.type === 'brochure_download') { broSet.add(i.pid); engagedSet.add(i.pid); }
      else if (i.type === 'event_question_submitted') { qSet.add(i.pid); engagedSet.add(i.pid); }
      else if (i.type === 'opted_out') optSet.add(i.pid);
      else if (i.type === 'nurture_email_sent') nurSet.add(i.pid);
    }
    const status = new Map(); let regsTotal = 0; const regsByStatus = { interested: 0, confirmed: 0, cancelled: 0, waitlisted: 0 };
    for (const r of ds.regs) {
      if (r.ts > end || !isExt(r.pid)) continue;
      regsTotal++;
      const hs = ds.histByReg.get(r.id) || [];
      let st = null; for (const h of hs) { if (h.ts <= end) st = h.status; else break; }
      st = st || 'interested';
      status.set(r.id, st); regsByStatus[st] = (regsByStatus[st] || 0) + 1;
      const m = get(r.cid); m.regs++; m[st]++;
      const p = st === 'confirmed' ? (engagedSet.has(r.pid) ? A0.show_confirmed_engaged : A0.show_confirmed_other) : st === 'interested' ? A0.show_interested : st === 'waitlisted' ? A0.show_waitlisted : 0;
      m.expected += p; expectedTotal += p;
    }

    const visitorFirst = new Map(); const admissions = { admitted_verified: 0, denied: 0, pending: 0, other: 0 };
    const sourcesByPerson = new Map(); const daysByPerson = new Map();
    for (const c of ds.checkins) {
      if (c.ts > end) continue;
      if (c.result === 'admitted' && c.verif === 'verified') admissions.admitted_verified++;
      else if (c.result === 'denied') admissions.denied++; else if (c.result === 'pending') admissions.pending++; else admissions.other++;
      if (!(c.result === 'admitted' && c.verif === 'verified') || !isExt(c.pid)) continue;
      if (!visitorFirst.has(c.pid) || c.ts < visitorFirst.get(c.pid).ts) visitorFirst.set(c.pid, c);
      if (!sourcesByPerson.has(c.pid)) sourcesByPerson.set(c.pid, new Set()); sourcesByPerson.get(c.pid).add(c.source);
      if (!daysByPerson.has(c.pid)) daysByPerson.set(c.pid, new Set()); daysByPerson.get(c.pid).add(c.ts.slice(0, 10));
    }
    let walkinVisitors = 0, registeredVisitors = 0;
    for (const pid of visitorFirst.keys()) {
      const p = ds.personById.get(pid);
      if (p.cid) { get(p.cid).visitors++; registeredVisitors++; } else walkinVisitors++;
    }
    const visitors = visitorFirst.size;
    let manualOnly = 0; for (const s of sourcesByPerson.values()) if (s.size === 1 && s.has('manual')) manualOnly++;
    const dayCounts = {}; let bothDays = 0;
    for (const s of daysByPerson.values()) { for (const d of s) dayCounts[d] = (dayCounts[d] || 0) + 1; if (s.size > 1) bothDays++; }

    const tally = (set, key) => { for (const pid of set) { const p = ds.personById.get(pid); if (p && p.cid && p.first_seen <= end) get(p.cid)[key]++; } };
    tally(engagedSet, 'engaged'); tally(optSet, 'optouts'); tally(broSet, 'brochure'); tally(qSet, 'questions'); tally(nurSet, 'nurture_sent');

    // target version in force
    let target = null; for (const t of ds.targets) if (t.effective_at <= end) target = t;
    target = target || ds.targets[0];

    const totals = blank();
    for (const [cid, m] of by) for (const k in totals) totals[k] += m[k];
    totals.leads = leadsTotal; totals.visitors = visitors; totals.regs = regsTotal;
    Object.assign(totals, regsByStatus);

    // campaign table rows with derived rates
    const A = ds.assumptions;
    const blended = derive(totals, A);
    const camp = [];
    for (const c of ds.campaigns) {
      const m = by.get(c.id) || blank();
      const r = derive(m, A);
      camp.push({ id: c.id, name: c.name, channel: c.channel, owner: c.owner, status: c.status, planned_budget: c.planned_budget, notes: c.notes, source: c.source, ...m, ...r });
    }
    const eventStarted = end >= meta.event_start; const eventOver = end >= meta.event_end;
    for (const r of camp) Object.assign(r, health(r, blended, eventStarted));

    // pacing & projection
    const start = meta.history_start, evDay = meta.event_start.slice(0, 10);
    const elapsed = Math.max(0, Math.min(1, daysBetween(start, asOf) / Math.max(1, daysBetween(start, evDay))));
    const last14Regs = ds.regs.filter(r => r.ts <= end && r.ts > endOf(addDays(asOf, -14)) && isExt(r.pid)).length;
    const daysLeft = Math.max(0, daysBetween(asOf, evDay) - 1);
    const futureRegs = eventStarted ? 0 : Math.round(last14Regs / 14 * daysLeft);
        let projVisitors, projBasis;
    if (eventOver) { projVisitors = visitors; projBasis = 'actual (event finished)'; }
    else if (eventStarted) { projVisitors = visitors; projBasis = 'actual so far (event in progress)'; }
    else {
      const avgP = regsTotal ? expectedTotal / regsTotal : A.show_confirmed_other;
      const fromRegs = expectedTotal + futureRegs * avgP;
      projVisitors = Math.round(fromRegs / (1 - A.walkin_share));
      projBasis = 'Forecast (assumptions): each registration weighted by show-up rate — confirmed & engaged ' + A.show_confirmed_engaged + ', confirmed other ' + A.show_confirmed_other + ', interested ' + A.show_interested + ', waitlisted ' + A.show_waitlisted + '; plus new registrations at the last-14-day pace; plus walk-ins at ' + Math.round(A.walkin_share * 100) + '% of visitors';
    }
    const last14Spend = sum(ds.daily.filter(d => d.date <= asOf && d.date > addDays(asOf, -14)), d => +d.spend || 0);
    const spendDaysLeft = Math.max(0, daysBetween(asOf, meta.event_end.slice(0, 10)));
    const projSpend = Math.round(totals.spend + (eventOver ? 0 : last14Spend / 14 * spendDaysLeft));

    const unattributed = { walkin_people: walkinPeople, walkin_visitors: walkinVisitors };
    return {
      as_of: asOf, phase: eventOver ? 'post-event' : eventStarted ? 'event in progress' : 'pre-event',
      target: target && { version: target.version, effective_at: target.effective_at, people_goal: target.people_goal, registration_goal: target.registration_goal, visitor_goal: target.visitor_goal, budget: target.budget },
      totals: { ...totals, ...blended, registered_visitors: registeredVisitors, walkin_visitors: walkinVisitors },
      pacing: {
        elapsed_share_to_event: round(elapsed, 3),
        leads_expected_linear: target ? Math.round(target.people_goal * elapsed) : null,
        regs_expected_linear: target ? Math.round(target.registration_goal * elapsed) : null,
        leads_vs_goal: target ? round(leadsTotal / target.people_goal, 3) : null,
        regs_vs_goal: target ? round(regsTotal / target.registration_goal, 3) : null,
        visitors_vs_goal: target ? round(visitors / target.visitor_goal, 3) : null,
        spend_vs_budget: target ? round(totals.spend / target.budget, 3) : null
      },
      projection: { visitors: projVisitors, basis: projBasis, vs_goal: target ? round(projVisitors / target.visitor_goal, 3) : null, new_regs_expected: futureRegs, registrations_last_14_days: last14Regs, spend_at_event_end: projSpend, spend_vs_budget: target ? round(projSpend / target.budget, 3) : null },
      campaigns: camp, unattributed,
      admissions: { ...admissions, manual_only_visitors: manualOnly, visitors_by_day: dayCounts, attended_both_days: bothDays },
      people_by_type: typeCounts,
      quality: ds.quality, assumptions: A
    };
  }

  function round(x, d) { return x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d; }

  function derive(m, A) {
    const expected = m.expected;
    return {
      ctr: round(div(m.clicks, m.impr), 4),
      lead_to_reg: round(div(m.regs, m.leads), 3),
      confirm_rate: round(div(m.confirmed, m.regs), 3),
      cancel_rate: round(div(m.cancelled, m.regs), 3),
      show_up_rate: round(div(m.visitors, m.regs), 3),
      visit_per_confirmed: round(div(m.visitors, m.confirmed), 3),
      engaged_share: round(div(m.engaged, m.leads), 3),
      optout_share: round(div(m.optouts, m.leads), 3),
      cost_per_lead: round(div(m.spend, m.leads), 0),
      cost_per_reg: round(div(m.spend, m.regs), 0),
      cost_per_visitor: round(div(m.spend, m.visitors), 0),
      expected_visitors: Math.round(expected),
      cost_per_expected_visitor: round(div(m.spend, expected), 0)
    };
  }

  /* Rules from slide 3: lead quality first, then cost, then bottleneck. */
  function health(r, b, eventStarted) {
    const reasons = [];
    if (r.leads < 30) return { health: 'Too early', reasons: ['fewer than 30 leads'], bottleneck: null };
    const stages = [['click-through', r.ctr, b.ctr], ['lead → registration', r.lead_to_reg, b.lead_to_reg], ['registration → confirmed', r.confirm_rate, b.confirm_rate]];
    if (eventStarted) stages.push(['confirmed → attended', r.visit_per_confirmed, b.visit_per_confirmed]);
    let bottleneck = null, worst = 1;
    for (const [n, v, bv] of stages) { if (v == null || !bv) continue; const ratio = v / bv; if (ratio < worst) { worst = ratio; bottleneck = { stage: n, value: v, blended: bv, ratio: round(ratio, 2) }; } }
    if (bottleneck && bottleneck.ratio >= 0.9) bottleneck = null;
    const costKey = eventStarted && r.visitors ? 'cost_per_visitor' : 'cost_per_reg';
    const cost = r[costKey], bcost = b[costKey];
    let h = 'Watch';
    if (r.optout_share > 0.08) reasons.push('opt-outs ' + pct(r.optout_share) + ' > 8%');
    if (r.engaged_share != null && r.engaged_share < 0.35) reasons.push('engaged leads ' + pct(r.engaged_share) + ' < 35%');
    if (cost && bcost && cost > 1.75 * bcost && r.regs >= 30) reasons.push(costKey.replace(/_/g, ' ') + ' ₹' + cost + ' > 1.75× blended ₹' + bcost);
    if (reasons.length) h = 'Stop';
    else {
      if (r.engaged_share != null && r.engaged_share < 0.6) reasons.push('engaged leads ' + pct(r.engaged_share) + ' between 35% and 60%');
      if (bottleneck) reasons.push('bottleneck at ' + bottleneck.stage + ' (' + Math.round(bottleneck.ratio * 100) + '% of blended)');
      if (reasons.length) h = 'Fix';
      else if ((r.engaged_share ?? 0) >= 0.6 && (r.optout_share ?? 0) <= 0.05 && cost && bcost && cost <= bcost) { h = 'Scale'; reasons.push('engaged ' + pct(r.engaged_share) + ', opt-outs ' + pct(r.optout_share) + ', ' + costKey.replace(/_/g, ' ') + ' ₹' + cost + ' ≤ blended ₹' + bcost); }
      else reasons.push('within thresholds, not clearly better than blend');
    }
    return { health: h, reasons, bottleneck };
  }
  const pct = x => (x == null ? 'n/a' : Math.round(x * 1000) / 10 + '%');

  /* ---------- 4. time series ---------- */
  const METRICS = ['spend', 'impressions', 'clicks', 'reach', 'sessions', 'registration_starts', 'leads', 'registrations', 'confirmations', 'cancellations', 'opt_outs', 'verified_visitors'];
  function timeseries(ds, { metric, campaign_id, start, end, granularity, cumulative }) {
    if (!METRICS.includes(metric)) throw new Error('metric must be one of ' + METRICS.join(', '));
    start = start || ds.meta.history_start; end = end || ds.meta.history_end;
    const isExt = pid => { const p = ds.personById.get(pid); return p && p.type === 'external'; };
    const pts = new Map();
    const add = (date, v) => { if (date < start || date > end) return; pts.set(date, (pts.get(date) || 0) + v); };
    const cOk = cid => !campaign_id || cid === campaign_id;
    const dailyKey = { spend: 'spend', impressions: 'impr', clicks: 'clicks', reach: 'reach', sessions: 'sessions', registration_starts: 'starts' }[metric];
    if (dailyKey) for (const d of ds.daily) { if (cOk(d.cid)) add(d.date, +d[dailyKey] || 0); }
    else if (metric === 'leads') for (const p of ds.people) { if (p.type === 'external' && cOk(p.cid) && (!campaign_id || p.cid)) add(p.first_seen.slice(0, 10), 1); }
    else if (metric === 'registrations') for (const r of ds.regs) { if (isExt(r.pid) && cOk(r.cid)) add(r.ts.slice(0, 10), 1); }
    else if (metric === 'confirmations' || metric === 'cancellations') {
      const want = metric === 'confirmations' ? 'confirmed' : 'cancelled';
      for (const h of ds.hist) { const r = ds.regById.get(h.rid); if (r && isExt(r.pid) && cOk(r.cid) && h.status === want) add(h.ts.slice(0, 10), 1); }
    } else if (metric === 'opt_outs') for (const i of ds.interactions) { if (i.type === 'opted_out' && isExt(i.pid) && cOk(i.cid)) add(i.ts.slice(0, 10), 1); }
    else if (metric === 'verified_visitors') {
      const first = new Map();
      for (const c of ds.checkins) if (c.result === 'admitted' && c.verif === 'verified' && isExt(c.pid)) { if (!first.has(c.pid) || c.ts < first.get(c.pid).ts) first.set(c.pid, c); }
      for (const c of first.values()) { const p = ds.personById.get(c.pid); if (!campaign_id || p.cid === campaign_id) add(c.ts.slice(0, 10), 1); }
    }
    granularity = granularity || (daysBetween(start, end) > 60 ? 'week' : 'day');
    const out = new Map();
    for (let d = start; d <= end; d = addDays(d, 1)) { const k = granularity === 'week' ? weekStart(d) : d; out.set(k, (out.get(k) || 0) + (pts.get(d) || 0)); }
    let series = [...out].map(([period, value]) => ({ period, value }));
    if (cumulative) { let s = 0; series = series.map(p => ({ period: p.period, value: (s += p.value) })); }
    return { metric, campaign_id: campaign_id || 'all', granularity, start, end, cumulative: !!cumulative, points: series, total: cumulative ? (series.at(-1)?.value || 0) : sum(series, p => p.value) };
  }

  /* ---------- 5. attendance by segment (registrations → verified visitors) ---------- */
  const DIMENSIONS = ['campaign', 'registration_week', 'latest_status', 'engagement', 'checkin_day', 'checkin_source', 'checkin_result', 'first_touch_source', 'person_type'];
  function segment(ds, { dimension, campaign_id, as_of }) {
    if (!DIMENSIONS.includes(dimension)) throw new Error('dimension must be one of ' + DIMENSIONS.join(', '));
    const asOf = as_of || ds.meta.history_end; const end = endOf(asOf);
    const isExt = pid => { const p = ds.personById.get(pid); return p && p.type === 'external'; };
    const visited = new Set(); const chkByPerson = new Map();
    for (const c of ds.checkins) { if (c.ts > end) continue; if (!chkByPerson.has(c.pid)) chkByPerson.set(c.pid, []); chkByPerson.get(c.pid).push(c); if (c.result === 'admitted' && c.verif === 'verified' && isExt(c.pid)) visited.add(c.pid); }
    const groups = new Map(); const bump = (k, v) => { if (!groups.has(k)) groups.set(k, { group: k, registrations: 0, visitors: 0 }); const g = groups.get(k); g.registrations++; if (v) g.visitors++; };
    const cname = new Map(ds.campaigns.map(c => [c.id, c.name]));
    if (['checkin_day', 'checkin_source', 'checkin_result', 'first_touch_source', 'person_type'].includes(dimension)) {
      const g2 = new Map(); const inc = (k, pid) => { if (!g2.has(k)) g2.set(k, new Set()); g2.get(k).add(pid); };
      if (dimension === 'person_type' || dimension === 'first_touch_source') {
        for (const p of ds.people) if (p.first_seen <= end && (!campaign_id || p.cid === campaign_id)) { const k = dimension === 'person_type' ? p.type : p.src; if (!groups.has(k)) groups.set(k, { group: k, people: 0, verified_visitors: 0 }); groups.get(k).people++; if (visited.has(p.id) || (chkByPerson.get(p.id) || []).some(c => c.result === 'admitted' && c.verif === 'verified')) groups.get(k).verified_visitors++; }
        return { dimension, as_of: asOf, note: dimension === 'person_type' ? 'verified_visitors counts admitted+verified people of every type here; goals count only external people' : 'people by first-touch source', groups: [...groups.values()] };
      }
      for (const [pid, list] of chkByPerson) { const p = ds.personById.get(pid); if (!p || p.type !== 'external' || (campaign_id && p.cid !== campaign_id)) continue; for (const c of list) { if (dimension === 'checkin_result') inc(c.result + '/' + c.verif, pid); else if (c.result === 'admitted' && c.verif === 'verified') inc(dimension === 'checkin_day' ? c.ts.slice(0, 10) : c.source, pid); } }
      return { dimension, as_of: asOf, note: 'unique external people per group; a person can appear in several groups (e.g. both days, scanner and manual)', groups: [...g2].map(([k, s]) => ({ group: k, people: s.size })) };
    }
    const flags = new Map();
    if (dimension === 'engagement') for (const i of ds.interactions) { if (i.ts > end) continue; if (!flags.has(i.pid)) flags.set(i.pid, new Set()); flags.get(i.pid).add(i.type); }
    for (const r of ds.regs) {
      if (r.ts > end || !isExt(r.pid) || (campaign_id && r.cid !== campaign_id)) continue;
      const v = visited.has(r.pid);
      if (dimension === 'campaign') bump(cname.get(r.cid) || r.cid, v);
      else if (dimension === 'registration_week') bump(weekStart(r.ts.slice(0, 10)), v);
      else if (dimension === 'latest_status') { let st = 'interested'; for (const h of ds.histByReg.get(r.id) || []) if (h.ts <= end) st = h.status; bump(st, v); }
      else if (dimension === 'engagement') {
        const f = flags.get(r.pid) || new Set();
        for (const t of ['brochure_download', 'event_question_submitted', 'nurture_email_sent', 'nurture_email_opened', 'nurture_email_clicked', 'opted_out']) bump((f.has(t) ? 'with ' : 'without ') + t, v);
      }
    }
    const out = [...groups.values()].map(g => ({ ...g, show_up_rate: round(div(g.visitors, g.registrations), 3) })).sort((a, b) => (a.group < b.group ? -1 : 1));
    return { dimension, as_of: asOf, campaign_id: campaign_id || 'all', note: 'show_up_rate = verified external visitors ÷ external registrations in the group. Correlation, not causation.', groups: out };
  }

  /* ---------- 6. people lookup ---------- */
  function findPeople(ds, { query, limit }) {
    const q = String(query || '').trim().toLowerCase(); if (!q) throw new Error('query is required');
    const hits = ds.people.filter(p => p.id.toLowerCase() === q || p.name.toLowerCase().includes(q)).slice(0, Math.min(+limit || 10, 15));
    const cname = new Map(ds.campaigns.map(c => [c.id, c.name]));
    return {
      query, matches: hits.length, note: hits.length > 1 ? 'Names are display labels and can be shared by different people; person_id is the identity.' : undefined,
      people: hits.map(p => {
        const reg = ds.regs.find(r => r.pid === p.id);
        const hist = reg ? (ds.histByReg.get(reg.id) || []).map(h => h.ts.slice(0, 16) + ' ' + h.status) : [];
        const chk = ds.checkins.filter(c => c.pid === p.id).map(c => c.ts.slice(0, 16) + ' ' + c.result + '/' + c.verif + ' (' + c.source + ')');
        const ints = ds.interactions.filter(i => i.pid === p.id).map(i => i.ts.slice(0, 10) + ' ' + i.type);
        return { person_id: p.id, name: p.name, type: p.type, first_seen: p.first_seen, first_touch: p.src, campaign: cname.get(p.cid) || null, registration: reg ? { id: reg.id, at: reg.ts } : null, status_history: hist, checkins: chk, interactions: ints.slice(0, 12) };
      })
    };
  }

  /* ---------- 7. safe calculator ---------- */
  function calculate(expr) {
    const s = String(expr || '');
    if (!/^[0-9+\-*/().,%\s^e]*$/i.test(s.replace(/\b(min|max|round|abs|sqrt)\b/g, ''))) throw new Error('only numbers, + - * / ^ ( ) and min, max, round, abs, sqrt are allowed');
    let t = s; // strip digit grouping (1,925 or 1,00,000) only outside function calls, where commas separate arguments
    if (!/\b(min|max)\s*\(/.test(t)) while (/(\d),(\d{2,3})(?!\d)/.test(t)) t = t.replace(/(\d),(\d{2,3})(?!\d)/g, '$1$2');
    const js = t.replace(/\^/g, '**').replace(/(\d+(?:\.\d+)?)%/g, '($1/100)').replace(/\b(min|max|round|abs|sqrt)\b/g, 'Math.$1');
    // eslint-disable-next-line no-new-func
    let v; try { v = Function('"use strict";return (' + js + ')')(); } catch (e) { throw new Error('could not parse the expression; write numbers without digit-grouping commas (e.g. 274000) and use commas only between min/max arguments'); }
    if (typeof v !== 'number' || !isFinite(v)) throw new Error('result is not a finite number');
    return { expression: s, result: Math.round(v * 1e6) / 1e6 };
  }

  /* ---------- 8. budget shift estimate ---------- */
  function budgetShift(ds, snap, { from_campaign_id, to_campaign_id, amount_inr }) {
    const amt = +amount_inr; if (!(amt > 0)) throw new Error('amount_inr must be positive');
    const f = snap.campaigns.find(c => c.id === from_campaign_id), t = snap.campaigns.find(c => c.id === to_campaign_id);
    if (!f || !t) throw new Error('unknown campaign id; use ids like C01..C07');
    const post = snap.phase !== 'pre-event';
    const key = post ? 'cost_per_visitor' : 'cost_per_expected_visitor';
    const e = ds.assumptions.marginal_efficiency;
    if (!f[key] || !t[key]) throw new Error('not enough data to estimate cost per visitor for one of the campaigns');
    const lost = amt / f[key], gained = amt / t[key] * e;
    return {
      from: f.name, to: t.name, amount_inr: amt, basis: key + (post ? ' (actual)' : ' (expected visitors weight each registration by status and engagement — see assumptions)'),
      from_cost_per_visitor: f[key], to_cost_per_visitor: t[key], marginal_efficiency_assumption: e,
      visitors_lost_estimate: Math.round(lost), visitors_gained_estimate: Math.round(gained), net_change_estimate: Math.round(gained - lost),
      caveat: 'Average-cost estimate. Assumes the receiving channel can absorb the money at ' + Math.round(e * 100) + '% of its observed efficiency and the giving channel loses visitors at its average cost. Not causal; test before committing all of it.'
    };
  }

  /* ---------- 9. what changed: this period vs the previous one ---------- */
  function changes(ds, asOf, days) {
    days = Math.max(1, Math.min(28, Math.round(+days || 7)));
    const p1 = addDays(asOf, -days), p2 = addDays(asOf, -2 * days);
    const a = compute(ds, asOf), b = compute(ds, p1), c = compute(ds, p2);
    const keys = [['leads', 'leads'], ['regs', 'registrations'], ['confirmed', 'confirmed_net'], ['cancelled', 'cancelled'], ['visitors', 'verified_visitors'], ['spend', 'spend_inr'], ['optouts', 'opt_outs']];
    const diff = (x, y, z) => { const o = {}; for (const [k, n] of keys) { const cur = (x[k] || 0) - (y[k] || 0), prev = (y[k] || 0) - (z[k] || 0); o[n] = { this_period: cur, previous_period: prev, change: cur - prev }; } return o; };
    const find = (s, id) => s.campaigns.find(r => r.id === id) || {};
    const camps = a.campaigns.map(r => ({ id: r.id, name: r.name, ...diff(r, find(b, r.id), find(c, r.id)) }));
    const movers = [...camps].sort((x, y) => Math.abs(y.registrations.change) - Math.abs(x.registrations.change)).slice(0, 3).map(m => ({ name: m.name, registrations_this_period: m.registrations.this_period, registrations_previous_period: m.registrations.previous_period, change: m.registrations.change, spend_this_period: m.spend_inr.this_period }));
    const healthChanges = a.campaigns.filter(r => find(b, r.id).health !== r.health).map(r => ({ name: r.name, from: find(b, r.id).health, to: r.health, reasons: r.reasons }));
    return { as_of: asOf, period_days: days, this_period: [addDays(p1, 1), asOf], previous_period: [addDays(p2, 1), p1], totals: diff(a.totals, b.totals, c.totals), biggest_registration_movers: movers, health_changes: healthChanges, campaigns: camps, note: 'Net counts: confirmed_net is the change in currently-confirmed registrations, so cancellations reduce it. Correlation only; a mover is not proof of cause.' };
  }

  const api = { changes, prepare, applyEdits, compute, timeseries, segment, findPeople, calculate, budgetShift, DEFAULT_ASSUMPTIONS, METRICS, DIMENSIONS, addDays, daysBetween, weekStart };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
