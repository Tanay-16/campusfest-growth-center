/* CampusFest Growth Center — UI, persistence and the embedded AI growth analyst. */
{
'use strict';
const E = window.Engine;
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v == null || !isFinite(v) ? '–' : Math.round(v).toLocaleString('en-IN'));
const inr = v => (v == null || !isFinite(v) ? '–' : (v < 0 ? '−₹' : '₹') + Math.abs(Math.round(v)).toLocaleString('en-IN'));
const pc = (v, d = 0) => (v == null || !isFinite(v) ? '–' : (v * 100).toFixed(d) + '%');
const fdate = d => { if (!d) return '–'; const dt = new Date(d.slice(0, 10) + 'T00:00:00Z'); return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
const uid = p => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const nowIso = () => new Date().toISOString();
let toastT; const toast = m => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => (t.style.display = 'none'), 3200); };

/* ================= persistence: shared db inside Claude, localStorage elsewhere ================= */
const COLLS = ['tasks', 'campaignEdits', 'dailyEdits', 'targetEdits', 'settings', 'log'];
const Store = {
  mode: 'loading', db: null, canWrite: true, data: Object.fromEntries(COLLS.map(c => [c, {}])), listeners: [], unsub: [],
  onChange(f) { this.listeners.push(f); }, emit() { for (const f of this.listeners) f(); },
  async init() {
    let db = null, user = null;
    if (window.claude && typeof window.claude.use === 'function') {
      try { [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]); } catch (e) { db = null; }
    }
    if (db) {
      this.db = db; this.mode = 'shared';
      try { const c = user ? await user.can('data.write') : null; if (c === false) this.canWrite = false; } catch (e) {}
      let pending = COLLS.length; const timer = setTimeout(() => { if (pending) { this.note = 'Shared data is slow to load; showing what has arrived.'; this.emit(); } }, 10000);
      for (const c of COLLS) {
        this.unsub.push(db.collection(c).onSnapshot(snap => {
          const o = {}; for (const d of snap.docs) o[d.id] = d.data();
          this.data[c] = o;
          if (!snap.metadata.fromCache && pending > 0) { pending--; if (!pending) clearTimeout(timer); }
          this.emit();
        }, err => { this.note = 'Shared data unavailable (' + err.code + ').'; this.emit(); }));
      }
    } else {
      this.mode = 'local';
      try { const raw = localStorage.getItem('cfgc.v1'); if (raw) this.data = { ...this.data, ...JSON.parse(raw) }; } catch (e) { this.note = 'Browser storage unavailable: changes last only for this visit.'; }
      this.emit();
    }
  },
  saveLocal() { try { localStorage.setItem('cfgc.v1', JSON.stringify(this.data)); } catch (e) { this.note = 'Could not save to browser storage.'; } },
  async set(c, id, obj) {
    if (this.mode === 'loading') { toast('Storage is still connecting; try again in a moment.'); throw new Error('loading'); }
    if (!this.canWrite) { toast('You have view-only access: changes are not saved.'); throw new Error('read-only'); }
    if (this.mode === 'shared') {
      try { await this.db.collection(c).doc(id).set(obj); }
      catch (e) { if (e && e.code === 'invalid_argument') { this.canWrite = false; render(); } toast('Save failed: ' + (e.code || e.message)); throw e; }
    } else { this.data[c] = { ...this.data[c], [id]: obj }; this.saveLocal(); this.emit(); }
  },
  async del(c, id) {
    if (!this.canWrite) { toast('You have view-only access.'); throw new Error('read-only'); }
    if (this.mode === 'shared') { try { await this.db.collection(c).doc(id).delete(); } catch (e) { toast('Delete failed: ' + (e.code || e.message)); throw e; } }
    else { const o = { ...this.data[c] }; delete o[id]; this.data[c] = o; this.saveLocal(); this.emit(); }
  }
};
async function logAction(kind, text, by) { try { await Store.set('log', uid('L'), { at: nowIso(), kind, text, by: by || 'team member' }); } catch (e) {} }

/* ================= state ================= */
const S = { base: null, ds: null, snap: null, asOf: '2025-04-20', tab: 'overview', selCamp: null, dailyFilter: { cid: '', month: '', page: 0 }, taskFilter: { owner: '', cid: '' }, sim: null };
const PRESETS = [['2025-02-15', 'Mid Feb'], ['2025-03-15', '15 Mar'], ['2025-04-05', 'Week before'], ['2025-04-20', 'Final']];
const TABS = [['overview', 'Overview'], ['campaigns', 'Campaigns'], ['decide', 'Decide'], ['execute', 'Tasks'], ['data', 'Data & targets'], ['about', 'Method']];
function editsFromStore() {
  const d = Store.data;
  const assumptions = d.settings.assumptions ? d.settings.assumptions.values : {};
  return { campaigns: d.campaignEdits, daily: d.dailyEdits, targets: d.targetEdits, assumptions };
}
function recompute() { S.ds = E.applyEdits(S.base, editsFromStore()); S.snap = E.compute(S.ds, S.asOf); }
const cname = id => (S.ds.campaigns.find(c => c.id === id) || {}).name || id || '—';
const owners = () => [...new Set(S.ds.campaigns.map(c => c.owner).filter(Boolean).concat(Object.values(Store.data.tasks).map(t => t.owner).filter(Boolean)))].sort();

/* ================= shell ================= */
function renderShell() {
  $('#presets').innerHTML = PRESETS.map(([d, l]) => `<button type="button" class="chip ${d === S.asOf ? 'on' : ''}" data-act="asof" data-v="${d}">${esc(l)}</button>`).join('');
  $('#tabs').innerHTML = TABS.map(([k, l]) => `<a href="#${k}" class="${k === S.tab ? 'on' : ''}">${esc(l)}</a>`).join('');
  $('#asof').value = S.asOf;
  const m = Store.mode === 'shared' ? 'Saved to the shared workspace' : Store.mode === 'local' ? 'Saved in this browser' : 'Connecting storage…';
  const t = S.snap.target;
  S.storageLabel = m + (Store.canWrite ? '' : ' · view only') + (Store.note ? ' · ' + Store.note : '');
}
function render() {
  if (!S.base) return;
  recompute(); renderShell();
  const f = { overview: vOverview, campaigns: vCampaigns, decide: vDecide, execute: vExecute, data: vData, about: vAbout }[S.tab] || vOverview;
  $('#main').innerHTML = f();
  if (S.tab === 'overview') drawPace();
  if (S.tab === 'campaigns' && S.selCamp) drawCampChart();
}

/* ================= overview ================= */
function headline(s) {
  const t = s.target, T = s.totals;
  if (s.phase === 'post-event') return `${num(T.visitors)} people attended — ${pc(T.visitors / t.visitor_goal)} of the ${num(t.visitor_goal)} goal`;
  if (s.phase === 'event in progress') return `${num(T.visitors)} people have attended so far — goal ${num(t.visitor_goal)}`;
  return `Heading for about ${num(s.projection.visitors)} attendees — ${pc(s.projection.vs_goal)} of the ${num(t.visitor_goal)} goal`;
}
function kpi(lab, val, goal, pace, meta, money, invert) {
  const w = goal ? Math.min(100, (val / goal) * 100) : 0; const pw = pace != null && goal ? Math.min(100, (pace / goal) * 100) : null;
  const ref = pace != null ? pace : goal; const r = ref ? val / ref : null;
  let st = '', cls = '';
  if (r != null) { if (invert) { st = r > 1 ? 'Over budget' : r > 0.97 ? 'Near limit' : 'Within budget'; cls = r > 1 ? 'bad' : r > 0.97 ? 'mid' : 'good'; } else if (pace != null) { st = r >= 1 ? 'Ahead of pace' : r >= 0.9 ? 'Slightly behind pace' : 'Behind pace'; cls = r >= 1 ? 'good' : r >= 0.9 ? 'mid' : 'bad'; } else { st = r >= 1 ? 'Goal met' : r >= 0.9 ? 'Just short of goal' : 'Short of goal'; cls = r >= 1 ? 'good' : r >= 0.9 ? 'mid' : 'bad'; } }
  return `<div class="card kpi"><div class="lab">${esc(lab)}</div><div class="val">${money ? inr(val) : num(val)}</div><div class="status ${cls}">${esc(st)}</div><div class="bar"><i style="width:${w}%"></i>${pw != null ? `<b style="left:${pw}%" title="where a straight line to the goal would be today"></b>` : ''}</div><div class="meta">${meta}</div></div>`;
}
function takeaways() {
  const s = S.snap, t = s.target, T = s.totals, out = [];
  if (s.phase === 'pre-event') out.push(['Where we stand', `On course for about ${num(s.projection.visitors)} visitors against a goal of ${num(t.visitor_goal)} (${pc(s.projection.vs_goal)}). Registrations are ${s.pacing.regs_vs_goal < s.pacing.elapsed_share_to_event ? 'behind' : 'ahead of'} a straight-line pace: ${num(T.regs)} vs ${num(s.pacing.regs_expected_linear)}.`]);
  else out.push(['Where we stand', `${num(T.visitors)} people attended against a goal of ${num(t.visitor_goal)}: ${T.visitors >= t.visitor_goal ? 'goal met' : num(t.visitor_goal - T.visitors) + ' short'}. ${num(T.regs - T.registered_visitors)} registered people (${pc(1 - T.registered_visitors / T.regs)}) never came.`]);
  const key = s.phase === 'pre-event' ? 'cost_per_reg' : 'cost_per_visitor';
  const good = s.campaigns.filter(c => c.health === 'Scale' && c[key]).sort((a, b) => a[key] - b[key]);
  if (good.length) out.push(['Working', `${good.slice(0, 2).map(c => `${c.name} (${inr(c[key])} per ${key === 'cost_per_reg' ? 'sign-up' : 'attendee'})`).join(' and ')} — cheapest, with engaged leads and few opt-outs.`]);
  const bad = s.campaigns.filter(c => c.health === 'Stop');
  if (bad.length) out.push(['Not working', bad.map(c => `${esc(c.name)}: ${pc(c.optout_share)} of leads opted out, ${pc(c.engaged_share)} engaged, ${inr(c[key])} per ${key === 'cost_per_reg' ? 'sign-up' : 'attendee'}`).join('. ') + '.']);
  const rec = recommendations()[0];
  if (rec) out.push(['Do next', `${esc(rec.title)}. <a href="#decide">See all actions</a>`]);
  return `<div class="take">${out.map(([k, v]) => `<p><b>${k}</b><span>${k === 'Not working' || k === 'Do next' ? v : esc(v)}</span></p>`).join('')}</div>`;
}
function vOverview() {
  const s = S.snap, t = s.target, T = s.totals, P = s.pacing, pr = s.projection;
  const pre = s.phase === 'pre-event';
  const cards = [
    kpi('People reached and identified', T.leads, t.people_goal, pre ? P.leads_expected_linear : null, `Goal ${num(t.people_goal)}`),
    kpi('Registered', T.regs, t.registration_goal, pre ? P.regs_expected_linear : null, `Goal ${num(t.registration_goal)} · ${num(T.confirmed)} confirmed`),
    pre ? kpi('Expected to attend (forecast)', pr.visitors, t.visitor_goal, null, `Goal ${num(t.visitor_goal)} · a forecast, not data`)
        : kpi('Actually attended', T.visitors, t.visitor_goal, null, `Goal ${num(t.visitor_goal)} · incl. ${num(T.walkin_visitors)} walk-ins`),
    kpi('Marketing spend', T.spend, t.budget, null, `Budget ${inr(t.budget)}${pre ? ` · heading for ${inr(pr.spend_at_event_end)}` : ''}`, true, true)
  ].join('');
  const st = [['Registered', T.regs, null], ['Confirmed', T.confirmed, pc(T.confirm_rate) + ' of registered'], [pre ? 'Expected to attend' : 'Attended (registered)', pre ? Math.round(T.expected_visitors) : T.registered_visitors, pre ? 'forecast' : pc(T.registered_visitors / T.regs) + ' of registered'], ['Walk-ins', T.walkin_visitors, pre ? 'after the event' : 'no registration']];
  const top = [['Identified people', T.leads, null], ['Registered', T.regs, pc(T.lead_to_reg) + ' of identified']];
  const max = Math.max(T.leads, 1);
  const bars = rows => rows.map(([l, v, c]) => `<div class="row"><div>${esc(l)}${c ? `<div class="conv">${esc(c)}</div>` : ''}</div><div class="fill" style="width:${Math.max(0.5, (v / max) * 100)}%"></div><div class="num">${num(v)}</div></div>`).join('');
  const al = alerts();
  return `<h2 class="find">${esc(headline(s))}</h2>
<p class="sub">Data as of the end of ${fdate(S.asOf)} · ${esc(s.phase)} · targets: ${esc(t.version)}. Change the date at the top right to replay the campaign.</p>
${takeaways()}
<div class="grid k4">${cards}</div>
<div class="sec">HOW PEOPLE MOVED THROUGH THE FUNNEL</div>
<div class="grid two">
<div class="card funnel"><h3>From interest to attendance</h3>${bars(top)}${bars(st.slice(1))}<p class="small muted" style="margin:10px 0 0">Ad impressions (${num(T.impr)}) and clicks (${num(T.clicks)}) are platform counts, not unique people, so they are left out of the bars.</p></div>
<div class="card"><h3>Sign-ups over time vs the pace needed</h3><div class="fig" id="pace" style="min-height:260px"></div>
<div class="legend"><span style="--c:var(--ink)">Registrations</span><span style="--c:var(--blue)">Identified people</span><span style="--c:var(--brick)">Pace to registration goal</span></div></div>
</div>
<div class="sec">WHAT NEEDS ATTENTION</div>
<div class="grid two">
<div class="card"><h3>Problems flagged by the rules</h3><ul class="alerts">${al.length ? al.map(a => `<li>${a}</li>`).join('') : '<li class="muted">Nothing is flagged at this date.</li>'}</ul></div>
${pre ? weekCard() : gateCard()}</div>
<details class="sum"><summary>More detail: forecast method, budget by campaign, gate and data-quality notes</summary>
<div class="grid two" style="margin-top:12px"><div class="card"><h3>Forecast, gate and data quality</h3><ul class="alerts small">
<li><b>${pre ? 'Forecast' : 'Visitors'}:</b> ${num(pr.visitors)} · ${esc(pr.basis)}</li>
${pre ? `<li><b>Registrations still expected:</b> ${num(pr.new_regs_expected)} at the last-14-day pace (${num(pr.registrations_last_14_days)} in 14 days)</li>` : ''}
<li><b>Gate:</b> ${num(s.admissions.denied)} denied and ${num(s.admissions.pending)} pending admission records; ${num(s.admissions.manual_only_visitors)} visitors recorded only by manual entry; ${num(s.admissions.attended_both_days)} came on both days.</li>
<li><b>Data hygiene:</b> removed ${s.quality.duplicate_daily_rows} duplicate spend rows, ${s.quality.duplicate_history_rows} duplicate status rows and ${s.quality.duplicate_checkin_rows} duplicate check-ins (import retries). Only admitted + verified check-ins of external people count.</li>
<li><b>Storage:</b> ${esc(S.storageLabel || '')} · ${S.ds.editCount} data edits</li>
</ul></div>${budgetCard()}</div></details>`;
}
function weekCard() {
  const ch = E.changes(S.ds, S.asOf, 7), T = ch.totals;
  const row = (l, k, money, sense = 1) => { const x = T[k]; const d = x.change; const good = d * sense; return `<tr><td>${l}</td><td class="n">${money ? inr(x.this_period) : num(x.this_period)}</td><td class="n">${money ? inr(x.previous_period) : num(x.previous_period)}</td><td class="n" style="color:${good > 0 ? 'var(--blue)' : good < 0 ? 'var(--brick)' : 'inherit'}">${d > 0 ? '+' : ''}${money ? inr(d) : num(d)}</td></tr>`; };
  const mv = ch.biggest_registration_movers.filter(m => m.change);
  return `<div class="card"><h3>What changed: last 7 days vs the 7 before</h3><table class="t"><thead><tr><th></th><th class="n">This week</th><th class="n">Week before</th><th class="n">Change</th></tr></thead><tbody>
${row('New leads', 'leads')}${row('New registrations', 'registrations')}${row('Net confirmed', 'confirmed_net')}${row('Cancellations', 'cancelled', false, -1)}${row('Spend', 'spend_inr', true, 0)}${row('Opt-outs', 'opt_outs', false, -1)}${S.snap.phase !== 'pre-event' ? row('Verified visitors', 'verified_visitors') : ''}</tbody></table>
<p class="small" style="margin:10px 0 0"><b>Driven by:</b> ${mv.length ? mv.map(m => `${esc(m.name)} ${m.change > 0 ? '+' : ''}${num(m.change)} registrations (${num(m.registrations_this_period)} vs ${num(m.registrations_previous_period)})`).join('; ') : 'no change in registrations.'}${ch.health_changes.length ? '<br><b>Health changes:</b> ' + ch.health_changes.map(h => `${esc(h.name)} ${esc(h.from)} → ${esc(h.to)}`).join('; ') : ''}</p></div>`;
}
function gateCard() {
  const s = S.snap, T = s.totals, a = s.admissions;
  const seg = E.segment(S.ds, { dimension: 'latest_status', as_of: S.asOf }).groups;
  const g = k => seg.find(x => x.group === k) || { registrations: 0, visitors: 0 };
  const days = Object.entries(a.visitors_by_day).sort();
  const lost = [['Confirmed but did not come', g('confirmed').registrations - g('confirmed').visitors], ['Cancelled', g('cancelled').registrations - g('cancelled').visitors], ['Still waitlisted (never released)', g('waitlisted').registrations - g('waitlisted').visitors], ['Never confirmed', g('interested').registrations - g('interested').visitors]];
  return `<div class="card"><h3>Who came, and who we lost</h3><table class="t"><tbody>
${days.map(([d, n]) => `<tr><td>Came on ${fdate(d)}</td><td class="n">${num(n)}</td></tr>`).join('')}
<tr><td>Came on both days</td><td class="n">${num(a.attended_both_days)}</td></tr>
<tr><td>Walked in without registering</td><td class="n">${num(T.walkin_visitors)}</td></tr></tbody></table>
<p class="small" style="margin:14px 0 6px"><b>${num(T.regs - T.registered_visitors)} registered people did not attend:</b></p>
<table class="t"><tbody>${lost.filter(x => x[1]).map(([l, n]) => `<tr><td>${l}</td><td class="n">${num(n)}</td></tr>`).join('')}</tbody></table>
<p class="small muted" style="margin:8px 0 0">Confirmed no-shows are the biggest lever for next time: reconfirm a week before and release the waitlist.</p></div>`;
}
function budgetCard() {
  const s = S.snap; const rows = s.campaigns.filter(c => c.planned_budget != null);
  const used = rows.reduce((a, c) => a + c.planned_budget, 0);
  return `<div class="card"><h3>Budget by campaign</h3>${rows.length ? `<table class="t"><thead><tr><th>Campaign</th><th class="n">Spent</th><th class="n">Planned</th><th class="n">Used</th></tr></thead><tbody>${rows.map(c => `<tr><td>${esc(c.name)}</td><td class="n">${inr(c.spend)}</td><td class="n">${inr(c.planned_budget)}</td><td class="n" style="color:${c.spend > c.planned_budget ? 'var(--brick)' : 'inherit'}">${pc(c.spend / c.planned_budget)}</td></tr>`).join('')}</tbody></table><p class="small muted">Planned total ${inr(used)} vs ${inr(s.target.budget)} approved.</p>` : `<p class="small">The source data has one total budget (${inr(s.target.budget)}), not one per campaign. Set planned budgets on the Campaigns tab or save a plan from the Decide simulator to track spend against them here.</p>`}
<p class="small muted">Spent so far ${inr(s.totals.spend)} of ${inr(s.target.budget)} (${pc(s.pacing.spend_vs_budget)}).</p></div>`;
}
function plain(r) {
  return r.replace(/^opt-outs (.+) > 8%$/, '$1 of leads asked not to be contacted (limit 8%)')
    .replace(/^engaged leads (.+) < 35%$/, 'only $1 of leads engaged (minimum 35%)')
    .replace(/^engaged leads (.+) between 35% and 60%$/, '$1 of leads engaged (aim for 60%+)')
    .replace(/^cost per (reg|visitor) ₹(\d+) > 1\.75× blended ₹(\d+)$/, (m, k, a, b) => `₹${a} per ${k === 'reg' ? 'sign-up' : 'attendee'}, vs ₹${b} on average (limit 1.75×)`)
    .replace(/^bottleneck at (.+) \((\d+)% of blended\)$/, 'weakest step is $1, at $2% of the average rate')
    .replace(/^engaged (.+), opt-outs (.+), cost per (reg|visitor) ₹(\d+) ≤ blended ₹(\d+)$/, (m, e, o, k, a, b) => `${e} of leads engaged, ${o} opted out, ₹${a} per ${k === 'reg' ? 'sign-up' : 'attendee'} vs ₹${b} average`);
}
function alerts() {
  const s = S.snap, out = [];
  for (const c of s.campaigns) if (c.health === 'Stop' || c.health === 'Fix') out.push(`<div class="flex"><span class="h ${c.health}">${c.health}</span><b>${esc(c.name)}</b><span class="sp"></span><button class="btn ghost small" data-act="taskFromRule" data-cid="${c.id}">Create task</button></div><div class="small muted" style="margin-top:4px">${esc(c.reasons.map(plain).join('; '))}</div>`);
  if (s.phase === 'pre-event') {
    if (s.pacing.regs_vs_goal < s.pacing.elapsed_share_to_event - 0.05) out.push(`<b>Registrations behind pace:</b> ${num(s.totals.regs)} vs ${num(s.pacing.regs_expected_linear)} on a straight line to ${num(s.target.registration_goal)}.`);
    if (s.projection.spend_vs_budget > 1) out.push(`<b>Spend on pace to exceed budget:</b> ${inr(s.projection.spend_at_event_end)} vs ${inr(s.target.budget)}.`);
    if (s.totals.waitlisted > 0) out.push(`<b>${num(s.totals.waitlisted)} registrations are waitlisted.</b> Waitlisted registrations are not admitted unless released; release or reconfirm them before the gates open.`);
  }
  const over = Object.values(Store.data.tasks).filter(t => t.status !== 'done' && t.due && t.due < S.asOf).length;
  if (over) out.push(`<b>${over} task${over > 1 ? 's' : ''} overdue</b> as of this date. <a href="#execute">Open tasks</a>`);
  return out;
}
function drawPace() {
  const host = $('#pace'); if (!host) return;
  const draw = () => {
    const W = host.clientWidth, H = host.clientHeight; if (!W) return;
    const regs = E.timeseries(S.ds, { metric: 'registrations', cumulative: true, granularity: 'day', end: S.ds.meta.history_end }).points;
    const leads = E.timeseries(S.ds, { metric: 'leads', cumulative: true, granularity: 'day', end: S.ds.meta.history_end }).points;
    const goal = S.snap.target.registration_goal, pg = S.snap.target.people_goal;
    const n = regs.length, pad = { l: 46, r: 12, t: 12, b: 26 };
    const ymax = Math.max(goal, pg, leads.at(-1).value) * 1.05;
    const x = i => pad.l + (i / (n - 1)) * (W - pad.l - pad.r), y = v => H - pad.b - (v / ymax) * (H - pad.t - pad.b);
    const evI = regs.findIndex(p => p.period >= S.ds.meta.event_start.slice(0, 10));
    const asI = regs.findIndex(p => p.period >= S.asOf);
    const path = (pts, upto) => pts.slice(0, upto + 1).map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.value).toFixed(1)).join('');
    let g = '';
    for (const v of [0, 1000, 2000, 3000, 4000].filter(v => v < ymax)) g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--rule)"/><text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${v ? v / 1000 + 'k' : 0}</text>`;
    const months = W > 520 ? regs.map((p, i) => [p, i]).filter(([p]) => p.period.endsWith('-01') || p.period === regs[0].period) : [];
    for (const [p, i] of months) g += `<text x="${x(i)}" y="${H - 8}" font-size="11" fill="var(--muted)">${new Date(p.period + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}</text>`;
    g += `<line x1="${x(0)}" y1="${y(0)}" x2="${x(evI)}" y2="${y(goal)}" stroke="var(--brick)" stroke-width="2" stroke-dasharray="5 4"/>`;
    g += `<line x1="${x(evI)}" x2="${x(evI)}" y1="${pad.t}" y2="${H - pad.b}" stroke="var(--rule)" stroke-dasharray="2 3"/><text x="${x(evI) - 4}" y="${pad.t + 10}" text-anchor="end" font-size="11" fill="var(--muted)">event</text>`;
    g += `<path d="${path(leads, asI)}" fill="none" stroke="var(--blue)" stroke-width="2"/><path d="${path(regs, asI)}" fill="none" stroke="var(--ink)" stroke-width="2.5"/>`;
    g += `<line x1="${x(asI)}" x2="${x(asI)}" y1="${pad.t}" y2="${H - pad.b}" stroke="var(--muted)"/>`;
    g += `<circle cx="${x(asI)}" cy="${y(regs[asI].value)}" r="4" fill="var(--ink)"/><text x="${Math.min(x(asI) + 6, W - 60)}" y="${y(regs[asI].value) - 8}" font-size="12" fill="var(--ink)">${num(regs[asI].value)}</text>`;
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative registrations and identified people over time">${g}</svg>`;
  };
  draw(); if (S.ro) S.ro.disconnect(); S.ro = new ResizeObserver(draw); S.ro.observe(host);
}

/* ================= campaigns ================= */
function vCampaigns() {
  const s = S.snap, post = s.phase !== 'pre-event', all = !!S.allCols;
  const cols = [
    ['Campaign', c => `<b>${esc(c.name)}</b><div class="small muted">${esc(c.owner || 'no owner')} · ${esc(c.status)}${c.source === 'user' ? ' · added' : ''}</div>`, false, true],
    ['Health', c => c.health ? `<span class="h ${esc(c.health.split(' ')[0])}">${esc(c.health)}</span>` : '', false, true],
    ['Spend', c => inr(c.spend) + (c.planned_budget != null ? `<div class="small muted">of ${inr(c.planned_budget)}</div>` : ''), true, true],
    ['Leads', c => num(c.leads), true, false],
    ['Registered', c => num(c.regs), true, true],
    ['Lead → reg.', c => pc(c.lead_to_reg), true, false],
    ['Confirmed', c => `${num(c.confirmed)} <span class="muted small">${pc(c.confirm_rate)}</span>`, true, false],
    ['Engaged leads', c => pc(c.engaged_share), true, true],
    ['Opt-outs', c => pc(c.optout_share, 1), true, true],
    ['₹ per sign-up', c => inr(c.cost_per_reg), true, true],
    [post ? 'Attended' : 'Expected to attend', c => num(post ? c.visitors : c.expected_visitors), true, true],
    [post ? 'Show-up' : 'Bottleneck', c => post ? pc(c.show_up_rate) : esc(c.bottleneck ? c.bottleneck.stage : '—'), post, all || post],
    [post ? '₹ per attendee' : '₹ per expected attendee', c => inr(post ? c.cost_per_visitor : c.cost_per_expected_visitor), true, true]
  ].filter(c => all || c[3]);
  const T = s.totals;
  const totRow = { name: 'All campaigns', owner: 'walk-ins: ' + num(s.unattributed.walkin_visitors) + ' attended with no campaign', status: '', health: '', ...T };
  const rows = s.campaigns.map(c => `<tr class="click ${S.selCamp === c.id ? 'sel' : ''}" data-act="selCamp" data-cid="${c.id}">${cols.map(([, f, n]) => `<td class="${n ? 'n' : ''}">${f(c)}</td>`).join('')}</tr>`).join('');
  const tot = `<tr>${cols.map(([h, f, n], i) => `<td class="${n ? 'n' : ''}">${i === 0 ? `<b>All campaigns</b><div class="small muted">${num(s.unattributed.walkin_visitors)} walk-ins had no campaign</div>` : i === 1 ? '' : f(totRow)}</td>`).join('')}</tr>`;
  return `<h2 class="find">${esc(campHeadline())}</h2>
<p class="sub">Each campaign's label comes from the rules on the Decide tab: lead quality (engaged leads, opt-outs) first, then cost. Click a row for its trend, settings and tasks.</p>
<div class="flex" style="margin-bottom:10px"><button class="btn ghost small" data-act="toggleCols">${all ? 'Show fewer columns' : 'Show all columns'}</button><span class="sp"></span><button class="btn ghost" data-act="newCampaign">Add campaign</button></div>
<div class="card scroll"><table class="t"><thead><tr>${cols.map(([h, , n]) => `<th class="${n ? 'n' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows}${tot}</tbody></table></div>
<p class="small muted">Engaged = downloaded the brochure or asked a question. Opt-out = asked not to be contacted. Leads are counted by first-touch campaign.</p>
${S.selCamp ? campDetail() : ''}`;
}
function campHeadline() {
  const s = S.snap; const stop = s.campaigns.filter(c => c.health === 'Stop'), scale = s.campaigns.filter(c => c.health === 'Scale');
  const key = s.phase === 'pre-event' ? 'cost_per_reg' : 'cost_per_visitor';
  const best = [...s.campaigns].filter(c => c[key]).sort((a, b) => a[key] - b[key])[0];
  if (!best) return 'Not enough campaign data at this date';
  return `${best.name} is the cheapest at ${inr(best[key])} per ${key === 'cost_per_reg' ? 'sign-up' : 'attendee'}${stop.length ? '; ' + stop.map(c => c.name).join(' and ') + (stop.length > 1 ? ' should stop' : ' should stop') : ''}`;
}
function campDetail() {
  const c = S.snap.campaigns.find(x => x.id === S.selCamp); if (!c) return '';
  const cc = S.ds.campaigns.find(x => x.id === c.id);
  const tasks = Object.entries(Store.data.tasks).filter(([, t]) => t.campaign_id === c.id);
  return `<div class="grid two" style="margin-top:14px">
<div class="card"><div class="flex"><h3 style="margin:0">${esc(c.name)} · weekly registrations and spend</h3><span class="sp"></span><button class="btn ghost small" data-act="askCamp" data-cid="${c.id}">Ask the analyst</button></div>
<div class="fig" id="campChart" style="min-height:240px"></div><div class="legend"><span style="--c:var(--ink)">Registrations / week</span><span style="--c:var(--brick)">Spend / week (₹)</span></div>
<p class="small"><span class="h ${esc(c.health.split(' ')[0])}">${esc(c.health)}</span> ${esc(c.reasons.map(plain).join('; '))}</p>
<p class="small muted">${esc(cc.objective || '')}${cc.audience ? ' · Audience: ' + esc(cc.audience) : ''}</p></div>
<div class="card"><h3>Settings</h3>
<div class="fields"><div class="field"><label for="cOwner">Owner</label><input id="cOwner" value="${esc(cc.owner || '')}"></div>
<div class="field"><label for="cStatus">Status</label><select id="cStatus">${['active', 'paused', 'stopped', 'scaling'].map(v => `<option ${v === cc.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
<div class="field"><label for="cBudget">Planned budget (₹)</label><input id="cBudget" type="number" min="0" step="500" value="${cc.planned_budget ?? ''}" placeholder="not set"></div></div>
<div class="field"><label for="cNotes">Notes</label><textarea id="cNotes" rows="2">${esc(cc.notes || '')}</textarea></div>
<div class="flex"><button class="btn" data-act="saveCamp" data-cid="${c.id}">Save campaign</button><button class="btn ghost" data-act="newTask" data-cid="${c.id}">New task</button></div>
<h3 style="margin-top:16px">Tasks (${tasks.length})</h3>${tasks.length ? tasks.map(([id, t]) => `<div class="small" style="padding:4px 0;border-bottom:1px solid var(--rule)"><a href="#" data-act="editTask" data-id="${id}">${esc(t.title)}</a> · ${esc(t.status)} · due ${fdate(t.due)}</div>`).join('') : '<p class="empty">No tasks for this campaign.</p>'}
</div></div>`;
}
function drawCampChart() {
  const host = $('#campChart'); if (!host) return;
  const cid = S.selCamp;
  const draw = () => {
    const W = host.clientWidth, H = host.clientHeight; if (!W) return;
    const r = E.timeseries(S.ds, { metric: 'registrations', campaign_id: cid, granularity: 'week' }).points;
    const sp = E.timeseries(S.ds, { metric: 'spend', campaign_id: cid, granularity: 'week' }).points;
    const pad = { l: 34, r: 44, t: 10, b: 24 }, n = r.length, bw = (W - pad.l - pad.r) / n;
    const rmax = Math.max(...r.map(p => p.value), 1) * 1.1, smax = Math.max(...sp.map(p => p.value), 1) * 1.1;
    let g = '';
    r.forEach((p, i) => { const h = (p.value / rmax) * (H - pad.t - pad.b); const past = p.period <= S.asOf; g += `<rect x="${pad.l + i * bw + 2}" y="${H - pad.b - h}" width="${Math.max(1, bw - 4)}" height="${h}" fill="var(--ink)" opacity="${past ? 0.85 : 0.2}"/>`; });
    g += `<path d="${sp.map((p, i) => (i ? 'L' : 'M') + (pad.l + i * bw + bw / 2).toFixed(1) + ' ' + (H - pad.b - (p.value / smax) * (H - pad.t - pad.b)).toFixed(1)).join('')}" fill="none" stroke="var(--brick)" stroke-width="2"/>`;
    g += `<text x="${pad.l - 4}" y="${pad.t + 10}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(rmax / 1.1)}</text><text x="${W - pad.r + 4}" y="${pad.t + 10}" font-size="11" fill="var(--brick)">₹${Math.round(smax / 1.1 / 1000)}k</text>`;
    if (W > 420) r.forEach((p, i) => { if (i % 3 === 0) g += `<text x="${pad.l + i * bw}" y="${H - 6}" font-size="11" fill="var(--muted)">${new Date(p.period + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</text>`; });
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly registrations and spend for ${esc(cname(cid))}">${g}</svg>`;
  };
  draw(); if (S.ro2) S.ro2.disconnect(); S.ro2 = new ResizeObserver(draw); S.ro2.observe(host);
}

/* ================= decide ================= */
function recommendations() {
  const s = S.snap, out = [];
  const key = s.phase === 'pre-event' ? 'cost_per_expected_visitor' : 'cost_per_visitor';
  const scale = s.campaigns.filter(c => c.health === 'Scale').sort((a, b) => a[key] - b[key]);
  for (const c of s.campaigns) {
    if (c.health === 'Stop') out.push({ cid: c.id, pri: 'high', title: `Freeze new spend on ${c.name}` + (scale[0] ? ` and test moving it to ${scale[0].name}` : ''), why: c.reasons.join('; ') });
    else if (c.health === 'Fix') out.push({ cid: c.id, pri: 'medium', title: `Fix ${c.bottleneck ? c.bottleneck.stage : 'lead quality'} in ${c.name}`, why: c.reasons.join('; ') });
  }
  for (const c of scale.slice(0, 2)) out.push({ cid: c.id, pri: 'medium', title: `Scale ${c.name}`, why: c.reasons.join('; ') });
  if (s.phase === 'pre-event' && s.totals.waitlisted) out.push({ cid: '', pri: 'high', title: `Release or reconfirm the ${s.totals.waitlisted} waitlisted registrations`, why: 'Waitlisted registrations are not admitted unless released (show-up assumption for waitlisted: ' + s.assumptions.show_waitlisted + ').' });
  if (s.phase === 'pre-event' && s.pacing.regs_vs_goal < s.pacing.elapsed_share_to_event - 0.05) out.push({ cid: '', pri: 'high', title: 'Close the registration gap to the straight-line pace', why: `${num(s.totals.regs)} registered vs ${num(s.pacing.regs_expected_linear)} expected by now.` });
  return out;
}
function vDecide() {
  const s = S.snap, recs = recommendations();
  S.sim = S.sim && S.sim.asOf === S.asOf ? S.sim : defaultSim();
  const sim = S.sim, res = simResult();
  return `<h2 class="find">${recs.length ? recs.length + ' recommended actions at this date' : 'No rule-based action at this date'}</h2>
<p class="sub">Recommendations come from fixed thresholds, not from the AI. Each can become a task with an owner and a due date; the analyst can explain or challenge them.</p>
<div class="card"><table class="t"><thead><tr><th>Action</th><th>Evidence</th><th></th></tr></thead><tbody>${recs.map((r, i) => `<tr><td><b>${esc(r.title)}</b><div class="small muted">${esc(r.pri)} priority${r.cid ? ' · ' + esc(cname(r.cid)) : ''}</div></td><td class="small">${esc(r.why.split('; ').map(plain).join('; '))}</td><td><button class="btn ghost small" data-act="taskFromRec" data-i="${i}">Create task</button></td></tr>`).join('') || '<tr><td colspan="3" class="empty">Nothing triggered.</td></tr>'}</tbody></table></div>
<div class="grid two" style="margin-top:14px">
<div class="card"><h3>Budget reallocation for the rest of the run</h3>
${s.phase !== 'pre-event' ? '<p class="small muted">The event has started, so remaining-budget planning is closed. Pick an earlier date to plan.</p>' : `
<p class="small">Remaining under the ${inr(s.target.budget)} budget: <b>${inr(sim.remaining)}</b>. The default split follows each campaign's last-14-day spend. Extra visitors = allocation ÷ cost per expected visitor × ${s.assumptions.marginal_efficiency} (assumed marginal efficiency).</p>
<div class="scroll"><table class="t sim"><thead><tr><th>Campaign</th><th class="n">₹/exp. visitor</th><th class="n">Allocation ₹</th><th class="n">Extra visitors</th></tr></thead><tbody>
${s.campaigns.map(c => `<tr><td>${esc(c.name)} <span class="h ${esc(c.health.split(' ')[0])}">${esc(c.health)}</span></td><td class="n">${inr(c.cost_per_expected_visitor)}</td><td class="n"><input type="number" min="0" step="1000" data-sim="${c.id}" value="${Math.round(sim.alloc[c.id] || 0)}" aria-label="Allocation for ${esc(c.name)}"></td><td class="n">${num(res.by[c.id])}</td></tr>`).join('')}
<tr><td><b>Total</b></td><td></td><td class="n"><b>${inr(res.total)}</b></td><td class="n"><b>${num(res.vis)}</b></td></tr></tbody></table></div>
<p class="small">${res.total > sim.remaining + 1 ? `<b style="color:var(--brick)">Over the remaining budget by ${inr(res.total - sim.remaining)}.</b> ` : ''}Default split yields ${num(res.baseVis)}; this plan yields <b>${num(res.vis)}</b> (${res.vis - res.baseVis >= 0 ? '+' : ''}${num(res.vis - res.baseVis)}).</p>
<div class="flex"><button class="btn ghost" data-act="simRules">Apply the rules: zero Stop, shift to Scale</button><button class="btn ghost" data-act="simReset">Reset</button><button class="btn" data-act="simSave">Save as planned budgets</button></div>`}
</div>
<div class="card"><h3>Decision rules (from the strategy deck)</h3><table class="t"><tbody>
<tr><td><span class="h Stop">Stop</span></td><td class="small">Opt-outs above 8% of leads, engaged leads below 35%, or cost per registration (per visitor after the event) above 1.75× the blend.</td></tr>
<tr><td><span class="h Fix">Fix</span></td><td class="small">Engaged leads between 35% and 60%, or a funnel stage below 90% of the blended rate (the bottleneck).</td></tr>
<tr><td><span class="h Scale">Scale</span></td><td class="small">Engaged leads at least 60%, opt-outs at most 5%, cost at or below the blend.</td></tr>
<tr><td><span class="h Watch">Watch</span></td><td class="small">Inside all thresholds but not clearly better than the blend.</td></tr>
<tr><td><span class="h Too">Too early</span></td><td class="small">Fewer than 30 leads.</td></tr></tbody></table>
<p class="small muted">Back-test: at 15 Mar 2025 these rules already flag Paid Social (opt-outs 9.5%, engaged 25%) while its cost per registration matched the blend. It finished with 50% show-up.</p></div></div>`;
}
function defaultSim() {
  const s = S.snap; const remaining = Math.max(0, s.target.budget - s.totals.spend);
  const recent = {}; let tot = 0;
  for (const d of S.ds.daily) if (d.date <= S.asOf && d.date > E.addDays(S.asOf, -14)) { recent[d.cid] = (recent[d.cid] || 0) + (+d.spend || 0); tot += +d.spend || 0; }
  const alloc = {}; for (const c of s.campaigns) alloc[c.id] = tot > 0 ? Math.max(0, (recent[c.id] || 0) / tot * remaining) : remaining / s.campaigns.length;
  return { asOf: S.asOf, remaining, alloc, base: { ...alloc } };
}
function simResult() {
  const s = S.snap, sim = S.sim, e = s.assumptions.marginal_efficiency; const by = {}; let vis = 0, total = 0, baseVis = 0;
  for (const c of s.campaigns) { const cpv = c.cost_per_expected_visitor; const a = +sim.alloc[c.id] || 0; total += a; by[c.id] = cpv ? a / cpv * e : 0; vis += by[c.id]; baseVis += cpv ? (+sim.base[c.id] || 0) / cpv * e : 0; }
  return { by, vis, total, baseVis };
}

/* ================= tasks ================= */
function vExecute() {
  const tf = S.taskFilter;
  const all = Object.entries(Store.data.tasks).filter(([, t]) => (!tf.owner || t.owner === tf.owner) && (!tf.cid || t.campaign_id === tf.cid));
  const colOf = st => all.filter(([, t]) => (t.status || 'todo') === st).sort((a, b) => (a[1].due || '9') < (b[1].due || '9') ? -1 : 1);
  const card = ([id, t]) => { const over = t.status !== 'done' && t.due && t.due < S.asOf; return `<div class="task ${over ? 'over' : ''}"><div class="tt">${esc(t.title)}</div>
<div class="small muted">${esc(t.owner || 'unassigned')} · due ${fdate(t.due)}${over ? ' · <b style="color:var(--brick)">overdue</b>' : ''} · ${esc(t.priority || 'medium')}${t.campaign_id ? ' · ' + esc(cname(t.campaign_id)) : ''}${t.source === 'AI analyst' ? ' · from analyst' : ''}</div>
${t.evidence ? `<div class="small" style="margin-top:4px">${esc(t.evidence)}</div>` : ''}
<div class="acts">${['todo', 'doing', 'done'].filter(x => x !== (t.status || 'todo')).map(x => `<button class="btn ghost small" data-act="moveTask" data-id="${esc(id)}" data-v="${x}">${{ todo: 'To do', doing: 'Start', done: 'Done' }[x]}</button>`).join('')}<button class="btn ghost small" data-act="editTask" data-id="${esc(id)}">Edit</button></div></div>`; };
  const counts = ['todo', 'doing', 'done'].map(st => colOf(st).length);
  const overdue = all.filter(([, t]) => t.status !== 'done' && t.due && t.due < S.asOf).length;
  return `<h2 class="find">${counts[0] + counts[1]} open tasks${overdue ? `, ${overdue} overdue at ${fdate(S.asOf)}` : ''}</h2>
<p class="sub">Tasks carry an owner, a due date, a campaign and the evidence behind them. The analyst can draft tasks; nothing is created until someone confirms it.</p>
<div class="flex" style="margin-bottom:12px">
<select class="chip" data-filter="owner" aria-label="Filter by owner"><option value="">All owners</option>${owners().map(o => `<option ${o === tf.owner ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
<select class="chip" data-filter="cid" aria-label="Filter by campaign"><option value="">All campaigns</option>${S.ds.campaigns.map(c => `<option value="${c.id}" ${c.id === tf.cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
<span class="sp"></span>${Object.keys(Store.data.tasks).length ? '' : '<button class="btn ghost" data-act="loadExamples">Load example tasks</button>'}<button class="btn" data-act="newTask">New task</button></div>
<div class="board">${[['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']].map(([st, l], i) => `<div class="col"><h3><span>${l}</span><span class="muted">${counts[i]}</span></h3>${colOf(st).map(card).join('') || '<p class="empty">Nothing here.</p>'}</div>`).join('')}</div>`;
}
function taskDialog(id, preset) {
  const t = id ? Store.data.tasks[id] : { status: 'todo', priority: 'medium', ...preset };
  openDialog(id ? 'Edit task' : 'New task', `
<div class="field"><label for="tTitle">Title</label><input id="tTitle" value="${esc(t.title || '')}" required></div>
<div class="fields"><div class="field"><label for="tOwner">Owner</label><input id="tOwner" list="ownerList" value="${esc(t.owner || '')}"><datalist id="ownerList">${owners().map(o => `<option value="${esc(o)}">`).join('')}</datalist></div>
<div class="field"><label for="tDue">Due</label><input id="tDue" type="date" value="${esc(t.due || '')}"></div>
<div class="field"><label for="tPri">Priority</label><select id="tPri">${['high', 'medium', 'low'].map(v => `<option ${v === t.priority ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
<div class="field"><label for="tStatus">Status</label><select id="tStatus">${['todo', 'doing', 'done'].map(v => `<option ${v === t.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
<div class="field"><label for="tCamp">Campaign</label><select id="tCamp"><option value="">None</option>${S.ds.campaigns.map(c => `<option value="${c.id}" ${c.id === t.campaign_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
<div class="field"><label for="tEv">Evidence / why</label><textarea id="tEv" rows="3">${esc(t.evidence || '')}</textarea></div>`,
  [id ? ['Delete', 'warn', async () => { await Store.del('tasks', id); logAction('task', 'Deleted task: ' + t.title); closeDialog(); toast('Task deleted'); }] : null,
   ['Cancel', 'ghost', closeDialog],
   ['Save', '', async () => {
     const title = $('#tTitle').value.trim(); if (!title) { $('#tTitle').focus(); return; }
     const obj = { ...t, title, owner: $('#tOwner').value.trim(), due: $('#tDue').value, priority: $('#tPri').value, status: $('#tStatus').value, campaign_id: $('#tCamp').value, evidence: $('#tEv').value.trim(), updated_at: nowIso(), created_at: t.created_at || nowIso(), source: t.source || 'team member' };
     const nid = id || uid('T'); await Store.set('tasks', nid, obj); logAction('task', (id ? 'Updated' : 'Created') + ' task: ' + title, obj.source); closeDialog(); toast(id ? 'Task saved' : 'Task created');
   }]].filter(Boolean));
}

/* ================= data & targets ================= */
function vData() {
  const f = S.dailyFilter; const s = S.snap;
  let list = S.ds.daily.filter(d => (!f.cid || d.cid === f.cid) && (!f.month || d.date.slice(0, 7) === f.month)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.cid < b.cid ? -1 : 1));
  const per = 40, pages = Math.max(1, Math.ceil(list.length / per)); f.page = Math.min(f.page, pages - 1);
  const pageRows = list.slice(f.page * per, f.page * per + per);
  const A = s.assumptions; const logs = Object.values(Store.data.log).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 25);
  return `<h2 class="find">Source data, targets and assumptions you can change</h2>
<p class="sub">Edits are saved as overlays on the original source pack, so the original stays available for testing and can be restored. Every chart, rule and analyst answer recomputes from the edited data.</p>
<div class="grid two">
<div class="card"><h3>Target versions</h3><div class="scroll"><table class="t"><thead><tr><th>Version</th><th>From</th><th class="n">People</th><th class="n">Registrations</th><th class="n">Visitors</th><th class="n">Budget</th><th></th></tr></thead><tbody>
${S.ds.targets.map(t => `<tr><td>${esc(t.version)}${t.edited ? ' <span class="pill">edited</span>' : ''}${t.source === 'user' ? ' <span class="pill">added</span>' : ''}</td><td>${fdate(t.effective_at)}</td><td class="n">${num(t.people_goal)}</td><td class="n">${num(t.registration_goal)}</td><td class="n">${num(t.visitor_goal)}</td><td class="n">${inr(t.budget)}</td><td><button class="btn ghost small" data-act="editTarget" data-id="${esc(t.id)}">Edit</button></td></tr>`).join('')}
</tbody></table></div><button class="btn ghost small" data-act="editTarget" style="margin-top:8px">Add target version</button></div>
<div class="card"><h3>Planning assumptions</h3><p class="small muted">Used only for forecasts and the budget simulator, never for actuals.</p>
<div class="fields">${[['show_confirmed_engaged', 'Show-up: confirmed + engaged'], ['show_confirmed_other', 'Show-up: confirmed, not engaged'], ['show_interested', 'Show-up: still interested'], ['show_waitlisted', 'Show-up: waitlisted'], ['walkin_share', 'Walk-ins as share of visitors'], ['marginal_efficiency', 'Marginal efficiency of extra budget']].map(([k, l]) => `<div class="field"><label for="as_${k}">${l}</label><input id="as_${k}" type="number" step="0.01" min="0" max="1" value="${A[k]}"></div>`).join('')}</div>
<div class="flex"><button class="btn" data-act="saveAssump">Save assumptions</button><button class="btn ghost" data-act="resetAssump">Defaults</button></div></div></div>
<div class="card" style="margin-top:14px"><div class="flex"><h3 style="margin:0">Daily marketing records</h3><span class="sp"></span>
<select class="chip" data-dfilter="cid" aria-label="Campaign filter"><option value="">All campaigns</option>${S.ds.campaigns.map(c => `<option value="${c.id}" ${c.id === f.cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
<select class="chip" data-dfilter="month" aria-label="Month filter"><option value="">All months</option>${['2025-01', '2025-02', '2025-03', '2025-04'].map(m => `<option ${m === f.month ? 'selected' : ''}>${m}</option>`).join('')}</select>
<button class="btn small" data-act="editDaily">Add record</button></div>
<p class="small muted">${num(list.length)} records · spend ${inr(list.reduce((a, d) => a + (+d.spend || 0), 0))} · negative spend = vendor credit.</p>
<div class="scroll"><table class="t"><thead><tr><th>Date</th><th>Campaign</th><th class="n">Impr.</th><th class="n">Clicks</th><th class="n">Reach</th><th class="n">Sessions</th><th class="n">Form starts</th><th class="n">Spend</th><th></th></tr></thead><tbody>
${pageRows.map(d => `<tr><td>${esc(d.date)}${d.edited ? ' <span class="pill">edited</span>' : ''}${d.source === 'user' ? ' <span class="pill">added</span>' : ''}</td><td>${esc(cname(d.cid))}</td><td class="n">${num(d.impr)}</td><td class="n">${num(d.clicks)}</td><td class="n">${num(d.reach)}</td><td class="n">${num(d.sessions)}</td><td class="n">${num(d.starts)}</td><td class="n">${inr(d.spend)}</td><td><button class="btn ghost small" data-act="editDaily" data-id="${esc(d.id)}">Edit</button></td></tr>`).join('')}
</tbody></table></div>
<div class="flex" style="margin-top:8px"><button class="btn ghost small" data-act="dpage" data-v="-1" ${f.page ? '' : 'disabled'}>Previous</button><span class="small muted">Page ${f.page + 1} of ${pages}</span><button class="btn ghost small" data-act="dpage" data-v="1" ${f.page < pages - 1 ? '' : 'disabled'}>Next</button></div></div>
<div class="grid two" style="margin-top:14px"><div class="card"><h3>Change log</h3>${logs.length ? `<table class="t"><tbody>${logs.map(l => `<tr><td class="small muted" style="white-space:nowrap">${esc(new Date(l.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}</td><td class="small">${esc(l.text)}<div class="muted">${esc(l.by || '')}</div></td></tr>`).join('')}</tbody></table>` : '<p class="empty">No changes yet.</p>'}</div>
<div class="card"><h3>Restore the original source data</h3><p class="small">Removes every edit to targets, campaigns, daily records and assumptions. Tasks and the change log stay.</p><button class="btn warn" data-act="resetAll">Restore original data</button></div></div>`;
}
function dailyDialog(id) {
  const d = id ? S.ds.daily.find(x => x.id === id) : { date: S.asOf, cid: S.dailyFilter.cid || S.ds.campaigns[0].id, impr: 0, clicks: 0, reach: 0, sessions: 0, starts: 0, spend: 0 };
  const F = [['impr', 'Impressions'], ['clicks', 'Clicks'], ['reach', 'Reported reach'], ['sessions', 'Landing sessions'], ['starts', 'Registration starts'], ['spend', 'Spend ₹ (net)']];
  openDialog(id ? 'Edit daily record ' + id : 'Add daily record', `<div class="fields"><div class="field"><label for="dDate">Date</label><input id="dDate" type="date" min="2025-01-01" max="2025-04-30" value="${esc(d.date)}"></div>
<div class="field"><label for="dCid">Campaign</label><select id="dCid">${S.ds.campaigns.map(c => `<option value="${c.id}" ${c.id === d.cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
${F.map(([k, l]) => `<div class="field"><label for="d_${k}">${l}</label><input id="d_${k}" type="number" step="1" value="${+d[k] || 0}"></div>`).join('')}</div>`,
  [id ? ['Delete record', 'warn', async () => { const prev = Store.data.dailyEdits[id]; await Store.set('dailyEdits', id, prev && prev.isNew ? { ...prev, deleted: true } : { deleted: true, at: nowIso() }); logAction('data', 'Deleted daily record ' + id); closeDialog(); toast('Record removed'); }] : null,
   ['Cancel', 'ghost', closeDialog],
   ['Save', '', async () => {
     const row = { date: $('#dDate').value, cid: $('#dCid').value }; if (!row.date) return;
     for (const [k] of F) row[k] = Math.round(+$('#d_' + k).value || 0);
     const nid = id || uid('MAN'); const prev = Store.data.dailyEdits[nid];
     await Store.set('dailyEdits', nid, { row, isNew: id ? !!(prev && prev.isNew) : true, at: nowIso() });
     logAction('data', `${id ? 'Edited' : 'Added'} daily record ${nid}: ${cname(row.cid)} ${row.date}, spend ₹${row.spend}`); closeDialog(); toast('Saved: analytics updated');
   }]].filter(Boolean));
}
function targetDialog(id) {
  const t = id ? S.ds.targets.find(x => x.id === id) : { version: 'New plan', effective_at: S.asOf + ' 09:00:00', ...S.snap.target };
  openDialog(id ? 'Edit target version' : 'Add target version', `<div class="field"><label for="gV">Version name</label><input id="gV" value="${esc(id ? t.version : 'New plan')}"></div>
<div class="fields"><div class="field"><label for="gE">Effective from</label><input id="gE" type="date" value="${esc((t.effective_at || S.asOf).slice(0, 10))}"></div>
<div class="field"><label for="gP">People goal</label><input id="gP" type="number" value="${t.people_goal}"></div><div class="field"><label for="gR">Registration goal</label><input id="gR" type="number" value="${t.registration_goal}"></div>
<div class="field"><label for="gVi">Visitor goal</label><input id="gVi" type="number" value="${t.visitor_goal}"></div><div class="field"><label for="gB">Budget ₹</label><input id="gB" type="number" value="${t.budget}"></div></div>`,
  [id && S.ds.targets.length > 1 && t.source === 'user' ? ['Delete', 'warn', async () => { await Store.set('targetEdits', id, { deleted: true, isNew: true, fields: {} }); logAction('targets', 'Deleted target version ' + t.version); closeDialog(); }] : null,
   ['Cancel', 'ghost', closeDialog],
   ['Save', '', async () => {
     const fields = { version: $('#gV').value.trim() || 'Plan', effective_at: $('#gE').value + ' 09:00:00', people_goal: +$('#gP').value, registration_goal: +$('#gR').value, visitor_goal: +$('#gVi').value, budget: +$('#gB').value };
     const nid = id || uid('TV'); const isNew = !id || (Store.data.targetEdits[id] || {}).isNew || false;
     await Store.set('targetEdits', nid, { fields, isNew, at: nowIso() }); logAction('targets', `${id ? 'Edited' : 'Added'} targets "${fields.version}": ${fields.visitor_goal} visitors, ₹${fields.budget}`); closeDialog(); toast('Targets saved');
   }]].filter(Boolean));
}

/* ================= method ================= */
function vAbout() {
  const p = Analyst.provider;
  return `<h2 class="find">How the numbers and the analyst work</h2>
<div class="grid two"><div class="card"><h3>Definitions</h3><ul class="alerts small">
<li><b>As-of snapshot:</b> end of the chosen day in IST. Nothing dated later is counted, including later status changes.</li>
<li><b>Verified visitor:</b> a unique external person with at least one admitted + verified check-in. Denied, pending, unverified, staff, internal and test records never count. Repeated admissions count once.</li>
<li><b>Registration:</b> a distinct external person with a registration; status is the latest history version on or before the date.</li>
<li><b>Lead:</b> an identified external person, attributed to the fixed first-touch campaign. Walk-ins have no campaign.</li>
<li><b>Spend:</b> net posted debits less credits, whole INR, by posting date. Import duplicates (same ID) are removed.</li>
<li><b>Reach and impressions</b> are platform counts; summing them does not give unique people.</li>
<li><b>Expected visitors</b> (before the event) weight each registration by status and engagement using editable assumptions; they are forecasts, not data.</li></ul></div>
<div class="card"><h3>The AI analyst</h3><ul class="alerts small">
<li>Connected model: <b>${esc(p.label)}</b>.</li>
<li>It answers through tools that run the same engine as this page: overview, campaign table, time series, attendance by segment, people lookup, task list, a calculator and a budget-shift estimator.</li>
<li>It must cite numbers from tool results, label assumptions, and say when the data cannot answer (for example demographics, college names, ticket revenue, venue capacity or causal impact).</li>
<li>It can draft tasks, task updates and campaign changes. These appear as cards; nothing changes until a person confirms.</li>
<li>Outside claude.ai, deploy with the included Gemini proxy or paste a Gemini API key in Settings.</li></ul>
<button class="btn ghost small" data-act="aiSettings">AI settings</button></div></div>
<div class="card" style="margin-top:14px"><h3>Known limitations</h3><ul class="alerts small"><li>Attribution is the recorded source campaign only; the data cannot show incremental (causal) impact.</li><li>The budget simulator uses average cost per expected visitor scaled by an assumed marginal efficiency; real channels saturate.</li><li>Outside claude.ai, edits are saved in the browser only (no multi-user sync).</li><li>Check-ins, registrations and people are read-only source records; spend, targets, campaigns, tasks and assumptions are editable.</li></ul></div>`;
}

/* ================= dialog helpers ================= */
function openDialog(title, body, buttons) {
  $('#dlgH').textContent = title; $('#dlgB').innerHTML = body;
  const f = $('#dlgF'); f.innerHTML = '';
  for (const [l, cls, fn] of buttons) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + cls; b.textContent = l; b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { console.warn(e); } finally { b.disabled = false; } }; f.appendChild(b); }
  const d = $('#dlg'); if (!d.open) d.showModal();
}
function closeDialog() { const d = $('#dlg'); if (d.open) d.close(); }
function confirmDialog(title, text, okLabel, fn) { openDialog(title, `<p>${esc(text)}</p>`, [['Cancel', 'ghost', closeDialog], [okLabel, 'warn', async () => { await fn(); closeDialog(); }]]); }

/* ================= examples ================= */
const EXAMPLE_TASKS = [
  { title: 'Revise targets to 2,200 visitors and ₹3L budget', owner: 'Meera Iyer', due: '2025-03-15', priority: 'high', status: 'done', campaign_id: '', evidence: 'Launch plan was 1,800 visitors; registrations were ahead of pace in early March.' },
  { title: 'Freeze Paid Social cold prospecting; keep retargeting under ₹15k', owner: 'Arjun Verma', due: '2025-03-18', priority: 'high', status: 'todo', campaign_id: 'C02', evidence: 'At 15 Mar: opt-outs 9.5% of leads, only 25% engaged; cost per registration equal to blend hides weak quality.' },
  { title: 'Move Creator Partners budget to creators inside college contingents', owner: 'Nisha Rao', due: '2025-03-20', priority: 'high', status: 'todo', campaign_id: 'C03', evidence: 'Cost per registration ₹237 vs ₹121 blended at 15 Mar.' },
  { title: 'Launch Squad Pass on the referral page', owner: 'Dev Malhotra', due: '2025-03-22', priority: 'medium', status: 'doing', campaign_id: 'C05', evidence: 'Referral k-factor 0.14; squads unlock perks only when all four check in.' },
  { title: 'Audit the referral landing page → registration drop', owner: 'Dev Malhotra', due: '2025-03-19', priority: 'medium', status: 'todo', campaign_id: 'C05', evidence: 'Lead → registration at 49.5% vs 65% blended on 15 Mar.' },
  { title: 'Pilot the contingent points table with 10 partner colleges', owner: 'Meera Iyer', due: '2025-03-25', priority: 'medium', status: 'todo', campaign_id: 'C04', evidence: 'College Partnerships: highest engaged share (79%) and lowest opt-outs.' },
  { title: 'WhatsApp reconfirmation at T-7 with a 10% hold-out', owner: 'Arjun Verma', due: '2025-04-05', priority: 'high', status: 'todo', campaign_id: '', evidence: 'Nurture emails showed no show-up lift (69% vs 69%).' },
  { title: 'Auto-release the waitlist 48 hours before gates open', owner: 'Meera Iyer', due: '2025-04-10', priority: 'high', status: 'todo', campaign_id: '', evidence: 'Waitlisted registrations were never admitted.' },
  { title: 'Add a second scanner lane at the main gate', owner: 'Nisha Rao', due: '2025-04-11', priority: 'low', status: 'todo', campaign_id: '', evidence: 'Plan for the busiest hour; manual entries are slower to verify.' }
];

/* ================= events ================= */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act;
  if (el.tagName === 'A') e.preventDefault();
  try {
    if (a === 'asof') { setAsOf(el.dataset.v); }
    else if (a === 'toggleCols') { S.allCols = !S.allCols; render(); }
    else if (a === 'selCamp') { S.selCamp = S.selCamp === el.dataset.cid ? null : el.dataset.cid; render(); }
    else if (a === 'saveCamp') {
      const id = el.dataset.cid, prev = Store.data.campaignEdits[id] || {};
      const b = $('#cBudget').value; const fields = { ...(prev.fields || {}), owner: $('#cOwner').value.trim(), status: $('#cStatus').value, planned_budget: b === '' ? null : +b, notes: $('#cNotes').value.trim() };
      await Store.set('campaignEdits', id, { ...prev, fields, at: nowIso() }); logAction('campaign', `Updated ${cname(id)}: status ${fields.status}, owner ${fields.owner || '—'}, planned budget ${fields.planned_budget == null ? 'not set' : '₹' + fields.planned_budget}`); toast('Campaign saved');
    }
    else if (a === 'newCampaign') {
      openDialog('Add campaign', `<div class="field"><label for="ncN">Name</label><input id="ncN"></div><div class="fields"><div class="field"><label for="ncC">Channel</label><input id="ncC" value="other"></div><div class="field"><label for="ncO">Owner</label><input id="ncO" list="ol2"><datalist id="ol2">${owners().map(o => `<option value="${esc(o)}">`).join('')}</datalist></div><div class="field"><label for="ncB">Planned budget ₹</label><input id="ncB" type="number"></div></div><div class="field"><label for="ncA">Audience</label><input id="ncA"></div><p class="small muted">A new campaign has no people or registrations in the source data; add daily spend records on the Data tab.</p>`,
        [['Cancel', 'ghost', closeDialog], ['Add', '', async () => { const name = $('#ncN').value.trim(); if (!name) return; const id = 'U' + Date.now().toString(36).toUpperCase(); await Store.set('campaignEdits', id, { isNew: true, created: nowIso(), fields: { name, channel: $('#ncC').value.trim() || 'other', owner: $('#ncO').value.trim(), planned_budget: $('#ncB').value === '' ? null : +$('#ncB').value, audience: $('#ncA').value.trim(), status: 'active' } }); logAction('campaign', 'Added campaign ' + name); closeDialog(); toast('Campaign added'); }]]);
    }
    else if (a === 'newTask') taskDialog(null, { campaign_id: el.dataset.cid || '', due: E.addDays(S.asOf, 3) });
    else if (a === 'editTask') taskDialog(el.dataset.id);
    else if (a === 'moveTask') { const t = Store.data.tasks[el.dataset.id]; await Store.set('tasks', el.dataset.id, { ...t, status: el.dataset.v, updated_at: nowIso() }); logAction('task', `Moved "${t.title}" to ${el.dataset.v}`); }
    else if (a === 'taskFromRule') { const c = S.snap.campaigns.find(x => x.id === el.dataset.cid); taskDialog(null, { title: (c.health === 'Stop' ? 'Freeze spend on ' : 'Fix ') + c.name, campaign_id: c.id, owner: c.owner, due: E.addDays(S.asOf, 2), priority: c.health === 'Stop' ? 'high' : 'medium', evidence: `${fdate(S.asOf)}: ${c.reasons.join('; ')}` }); }
    else if (a === 'taskFromRec') { const r = recommendations()[+el.dataset.i]; const c = S.ds.campaigns.find(x => x.id === r.cid); taskDialog(null, { title: r.title, campaign_id: r.cid, owner: c ? c.owner : '', due: E.addDays(S.asOf, 2), priority: r.pri, evidence: `${fdate(S.asOf)}: ${r.why}` }); }
    else if (a === 'loadExamples') { for (const t of EXAMPLE_TASKS) await Store.set('tasks', uid('T'), { ...t, source: 'example', created_at: nowIso(), updated_at: nowIso() }); logAction('task', 'Loaded example tasks'); toast('Example tasks added'); }
    else if (a === 'editDaily') dailyDialog(el.dataset.id);
    else if (a === 'editTarget') targetDialog(el.dataset.id);
    else if (a === 'dpage') { S.dailyFilter.page += +el.dataset.v; render(); }
    else if (a === 'saveAssump') { const v = {}; for (const k of Object.keys(E.DEFAULT_ASSUMPTIONS)) { const x = +$('#as_' + k).value; if (isFinite(x) && x >= 0 && x <= 1) v[k] = x; } await Store.set('settings', 'assumptions', { values: v, at: nowIso() }); logAction('assumptions', 'Saved planning assumptions ' + JSON.stringify(v)); toast('Assumptions saved'); }
    else if (a === 'resetAssump') { await Store.del('settings', 'assumptions'); logAction('assumptions', 'Restored default assumptions'); }
    else if (a === 'resetAll') confirmDialog('Restore the original data?', 'This removes every edit to targets, campaigns, daily records and assumptions for everyone using this workspace.', 'Restore', async () => {
      for (const c of ['campaignEdits', 'dailyEdits', 'targetEdits']) for (const id of Object.keys(Store.data[c])) await Store.del(c, id);
      if (Store.data.settings.assumptions) await Store.del('settings', 'assumptions');
      logAction('data', 'Restored the original source data'); toast('Original data restored');
    });
    else if (a === 'simRules') { const s = S.snap, sim = S.sim; let pool = 0; const sc = s.campaigns.filter(c => c.health === 'Scale'); for (const c of s.campaigns) if (c.health === 'Stop') { pool += sim.alloc[c.id] || 0; sim.alloc[c.id] = 0; } const w = sc.reduce((x, c) => x + 1 / c.cost_per_expected_visitor, 0); for (const c of sc) sim.alloc[c.id] = (sim.alloc[c.id] || 0) + pool * (1 / c.cost_per_expected_visitor) / w; render(); }
    else if (a === 'simReset') { S.sim = null; render(); }
    else if (a === 'simSave') { for (const [cid, v] of Object.entries(S.sim.alloc)) { const prev = Store.data.campaignEdits[cid] || {}; const c = S.ds.campaigns.find(x => x.id === cid); const pb = Math.round((S.snap.campaigns.find(x => x.id === cid).spend || 0) + v); if (c.planned_budget === pb) continue; await Store.set('campaignEdits', cid, { ...prev, fields: { ...(prev.fields || {}), planned_budget: pb }, at: nowIso() }); } logAction('budget', 'Saved planned budgets from the simulator at ' + S.asOf); toast('Planned budgets saved (spend to date + allocation)'); }
    else if (a === 'askCamp') { openChat(); ask(`Diagnose ${cname(el.dataset.cid)} as of ${S.asOf}: what is driving its health status, where is the bottleneck, and what should we do next?`); }
    else if (a === 'aiSettings') aiSettings();
    else if (a === 'confirmProp') await Analyst.confirm(el.dataset.id);
    else if (a === 'dismissProp') Analyst.dismiss(el.dataset.id);
    else if (a === 'sug') { ask(el.dataset.q); }
  } catch (err) { console.warn(err); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'asof' && t.value) setAsOf(t.value);
  if (t.dataset.filter) { S.taskFilter[t.dataset.filter] = t.value; render(); }
  if (t.dataset.dfilter) { S.dailyFilter[t.dataset.dfilter] = t.value; S.dailyFilter.page = 0; render(); }
  if (t.dataset.sim) { S.sim.alloc[t.dataset.sim] = Math.max(0, +t.value || 0); render(); }
});
function setAsOf(d) { if (d < '2025-01-15') d = '2025-01-15'; if (d > '2025-04-20') d = '2025-04-20'; S.asOf = d; S.sim = null; render(); }
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (TABS.some(t => t[0] === h)) { S.tab = h; render(); window.scrollTo(0, 0); } });

/* ================= AI analyst ================= */
const TOOL_DEFS = [
  { name: 'get_overview', description: 'Funnel totals, goals (target version in force), pacing, spend vs budget, forecast, gate/admission stats and data-quality notes as of a date. Use first for most questions.', inputSchema: { type: 'object', properties: { as_of: { type: 'string', description: 'YYYY-MM-DD between 2025-01-15 and 2025-04-20; default = dashboard date' } } } },
  { name: 'get_campaigns', description: 'Per-campaign metrics as of a date: spend, impressions, clicks, CTR, leads, registrations, statuses, visitors, engaged and opt-out shares, cost per lead/registration/visitor, expected visitors, rule-based health with reasons, bottleneck stage, owner, status, planned budget.', inputSchema: { type: 'object', properties: { as_of: { type: 'string' }, campaign_ids: { type: 'array', items: { type: 'string' }, description: 'e.g. ["C02"]; omit for all' } } } },
  { name: 'get_recent_changes', description: 'What changed: totals and per-campaign counts for the last N days vs the N days before (default 7), biggest registration movers and health-label changes. Use for "why did X change", trends and week-over-week questions.', inputSchema: { type: 'object', properties: { as_of: { type: 'string' }, days: { type: 'number' } } } },
  { name: 'get_timeseries', description: 'Daily or weekly series for one metric, optionally one campaign. Metrics: ' + E.METRICS.join(', ') + '.', inputSchema: { type: 'object', properties: { metric: { type: 'string', enum: E.METRICS }, campaign_id: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, granularity: { type: 'string', enum: ['day', 'week'] }, cumulative: { type: 'boolean' } }, required: ['metric'] } },
  { name: 'segment_attendance', description: 'Registrations and verified visitors (show-up rate) by a dimension: ' + E.DIMENSIONS.join(', ') + '. Use for drivers of attendance, timing effects, engagement signals, check-in days and sources.', inputSchema: { type: 'object', properties: { dimension: { type: 'string', enum: E.DIMENSIONS }, campaign_id: { type: 'string' }, as_of: { type: 'string' } }, required: ['dimension'] } },
  { name: 'find_people', description: 'Look up people by name fragment or person_id; returns registration, status history, check-ins and interactions. Names can be shared by different people.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] } },
  { name: 'calculate', description: 'Evaluate arithmetic exactly (+ - * / ^ parentheses, %, min, max, round, abs, sqrt). Use for every derived number not returned by another tool.', inputSchema: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } },
  { name: 'simulate_budget_shift', description: 'Estimate visitors lost and gained by moving rupees from one campaign to another, using observed cost per (expected) visitor and the marginal-efficiency assumption. An estimate, not causal.', inputSchema: { type: 'object', properties: { from_campaign_id: { type: 'string' }, to_campaign_id: { type: 'string' }, amount_inr: { type: 'number' }, as_of: { type: 'string' } }, required: ['from_campaign_id', 'to_campaign_id', 'amount_inr'] } },
  { name: 'list_tasks', description: 'Current tasks with id, title, owner, due date, priority, status, campaign and evidence. Overdue is judged against the dashboard date.', inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['todo', 'doing', 'done', 'open'] }, campaign_id: { type: 'string' }, owner: { type: 'string' } } } },
  { name: 'propose_task', description: 'Draft a new task for the team. It is NOT created until the user clicks Confirm on the card. Include the evidence (numbers) in rationale.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, campaign_id: { type: 'string' }, owner: { type: 'string' }, due_date: { type: 'string', description: 'YYYY-MM-DD' }, priority: { type: 'string', enum: ['high', 'medium', 'low'] }, rationale: { type: 'string' } }, required: ['title', 'rationale'] } },
  { name: 'propose_task_update', description: 'Draft a change to an existing task (status, owner, due date, priority). Applied only after the user confirms.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'done'] }, owner: { type: 'string' }, due_date: { type: 'string' }, priority: { type: 'string', enum: ['high', 'medium', 'low'] }, rationale: { type: 'string' } }, required: ['task_id', 'rationale'] } },
  { name: 'propose_campaign_change', description: 'Draft a change to a campaign: status (active, paused, stopped, scaling), owner, planned budget in INR, notes. Applied only after the user confirms.', inputSchema: { type: 'object', properties: { campaign_id: { type: 'string' }, status: { type: 'string', enum: ['active', 'paused', 'stopped', 'scaling'] }, owner: { type: 'string' }, planned_budget_inr: { type: 'number' }, notes: { type: 'string' }, rationale: { type: 'string' } }, required: ['campaign_id', 'rationale'] } }
];
const dateArg = v => { const d = String(v || S.asOf).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('as_of must be YYYY-MM-DD'); if (d < '2025-01-15' || d > '2025-04-20') throw new Error('Data covers 2025-01-15 to 2025-04-20 only; ' + d + ' is outside it.'); return d; };
const slimCamp = c => ({ id: c.id, name: c.name, owner: c.owner, status: c.status, planned_budget: c.planned_budget, health: c.health, reasons: c.reasons, bottleneck: c.bottleneck, spend: c.spend, impressions: c.impr, clicks: c.clicks, ctr: c.ctr, sessions: c.sessions, registration_starts: c.starts, leads: c.leads, registrations: c.regs, interested: c.interested, confirmed: c.confirmed, cancelled: c.cancelled, waitlisted: c.waitlisted, visitors: c.visitors, lead_to_reg: c.lead_to_reg, confirm_rate: c.confirm_rate, show_up_rate: c.show_up_rate, visit_per_confirmed: c.visit_per_confirmed, engaged_share: c.engaged_share, optout_share: c.optout_share, nurture_emailed_leads: c.nurture_sent, cost_per_lead: c.cost_per_lead, cost_per_reg: c.cost_per_reg, cost_per_visitor: c.cost_per_visitor, expected_visitors: c.expected_visitors, cost_per_expected_visitor: c.cost_per_expected_visitor });
function overviewFor(d) {
  const s = d === S.asOf ? S.snap : E.compute(S.ds, d); const T = s.totals;
  return { as_of: s.as_of, phase: s.phase, target_in_force: s.target, totals: { identified_external_people: T.leads, registrations: T.regs, interested: T.interested, confirmed: T.confirmed, cancelled: T.cancelled, waitlisted: T.waitlisted, verified_visitors: T.visitors, registered_visitors: T.registered_visitors, walkin_visitors: T.walkin_visitors, spend_inr: T.spend, impressions: T.impr, clicks: T.clicks, landing_sessions: T.sessions, registration_starts: T.starts, lead_to_reg: T.lead_to_reg, confirm_rate: T.confirm_rate, show_up_rate_incl_walkins: T.show_up_rate, cost_per_reg: T.cost_per_reg, cost_per_visitor: T.cost_per_visitor, engaged_share: T.engaged_share, optout_share: T.optout_share }, pacing: s.pacing, forecast: s.projection, admissions: s.admissions, people_by_type: s.people_by_type, data_quality: s.quality, assumptions: s.assumptions, campaign_health: s.campaigns.map(c => ({ id: c.id, name: c.name, health: c.health })) };
}
const Analyst = {
  provider: { kind: 'none', label: 'checking…' }, turns: [], props: {}, busy: false, ctl: null, sample: null,
  async init() {
    let sample = null;
    if (window.claude && typeof window.claude.use === 'function') { try { sample = await window.claude.use('sample'); } catch (e) {} }
    if (sample) { this.sample = sample; let tools = false; try { const l = await sample.limits(); tools = !!l.tools; } catch (e) {} this.provider = { kind: 'claude', tools, label: 'Claude' + (tools ? ' with data tools' : ' (data in prompt)') }; }
    else {
      const key = (() => { try { return localStorage.getItem('cfgc.geminiKey'); } catch (e) { return null; } })();
      let proxy = false; if (location.protocol.startsWith('http') && !/claudeusercontent|claude\.ai/.test(location.host)) { try { const r = await fetch('api/gemini?ping=1'); proxy = r.ok; } catch (e) {} }
      if (proxy) this.provider = { kind: 'gemini', via: 'proxy', label: 'Gemini via server proxy' };
      else if (key) this.provider = { kind: 'gemini', via: 'key', key, label: 'Gemini (your key)' };
      else this.provider = { kind: 'none', label: 'No AI connected' };
    }
    $('#prov').textContent = this.provider.label; renderMsgs();
  },
  rules() {
    const s = S.snap;
    return `You are the Growth Analyst embedded in "CampusFest Growth Center", the command center for maximizing ACTUAL ATTENDANCE at a two-day college festival. Answer only from this app's data via tools; never from general knowledge about festivals.
DATA: CampusFest 2025 (fictional). Records cover 2025-01-15 to 2025-04-20; event on 12–13 Apr 2025 (IST). The user may have edited spend records, targets, campaigns or assumptions; tools always reflect current data. Dashboard as-of date: ${S.asOf} (phase: ${s.phase}). Treat "now/today/currently/so far" as that date unless the user names one.
DEFINITIONS: verified visitor = unique external person with ≥1 admitted+verified check-in (duplicates removed; staff/internal/test, denied, pending excluded). Registration = distinct external person registered; status = latest version ≤ date. Lead = identified external person by fixed first-touch campaign; walk-ins have no campaign. Spend = net INR (credits negative). Impressions/reach/sessions are not unique people. Engaged = brochure download or question. Health (Scale/Watch/Fix/Stop/Too early) is a fixed rule set, not your opinion. Expected visitors/forecast use editable ASSUMPTIONS (not data): ${JSON.stringify(s.assumptions)}.
CAMPAIGNS: ${S.ds.campaigns.map(c => c.id + '=' + c.name + ' (owner ' + (c.owner || '—') + ', ' + c.status + ')').join('; ')}.
NOT IN THE DATA (say so plainly and say what data would be needed): age, gender, college/institution names, city or location of people, ticket prices or revenue, sponsor money, venue capacity, weather, competitor events, unique reach across days, any causal/incremental lift, why a person did something, anything after 2025-04-20.
RULES:
1. Every number you state must come from a tool result or a calculate call in this turn. Use calculate for ratios, differences, sums and percentages you derive. Never guess.
2. Separate **Evidence** (tool data), **Assumptions** (forecast parameters, your judgment) and **Unknown**. Correlation is not causation; attribution is the recorded source campaign only.
3. If the data cannot answer, say "The data can't answer that" first, then give the closest supported answer.
4. Recommendations must cite the metric and threshold behind them. Prefer: scale what has high engaged share, low opt-outs, low cost per (expected) visitor; stop what breaks the rules.
5. To create or change work, call propose_task / propose_task_update / propose_campaign_change. They only create cards; say the user must confirm. Never claim something was created, saved or changed.
6. Format: lead with the answer in one or two sentences, then short bullets or a small markdown table, then one "Next step". Use ₹ with Indian digit grouping (e.g. ₹2,74,000). Keep it under 250 words unless asked for detail.
7. Follow-up questions refer to earlier turns; reuse their context.
8. Do not put digit-grouping commas inside calculate expressions (write 274000, not 2,74,000).`;
  },
  contextBlock() {
    const s = S.snap;
    return 'CURRENT SNAPSHOT (' + S.asOf + '): ' + JSON.stringify({ target: s.target, totals: { leads: s.totals.leads, registrations: s.totals.regs, confirmed: s.totals.confirmed, visitors: s.totals.visitors, spend: s.totals.spend }, forecast_visitors: s.projection.visitors, open_tasks: Object.values(Store.data.tasks).filter(t => t.status !== 'done').length });
  },
  async runTool(name, inp) {
    inp = inp || {};
    const note = addToolNote(name, inp);
    try {
      let r;
      if (name === 'get_overview') r = overviewFor(dateArg(inp.as_of));
      else if (name === 'get_campaigns') { const d = dateArg(inp.as_of); const s = d === S.asOf ? S.snap : E.compute(S.ds, d); const ids = Array.isArray(inp.campaign_ids) && inp.campaign_ids.length ? inp.campaign_ids.map(String) : null; r = { as_of: d, phase: s.phase, campaigns: s.campaigns.filter(c => !ids || ids.includes(c.id)).map(slimCamp), blended: { cost_per_reg: s.totals.cost_per_reg, cost_per_visitor: s.totals.cost_per_visitor, lead_to_reg: s.totals.lead_to_reg, confirm_rate: s.totals.confirm_rate, engaged_share: s.totals.engaged_share, optout_share: s.totals.optout_share, cost_per_expected_visitor: s.totals.cost_per_expected_visitor }, walkin_visitors_no_campaign: s.unattributed.walkin_visitors }; }
      else if (name === 'get_recent_changes') r = E.changes(S.ds, dateArg(inp.as_of), inp.days);
      else if (name === 'get_timeseries') { const ts = E.timeseries(S.ds, { metric: String(inp.metric), campaign_id: inp.campaign_id || undefined, start: inp.start ? dateArg(inp.start) : undefined, end: inp.end ? String(inp.end).slice(0, 10) : undefined, granularity: inp.granularity, cumulative: !!inp.cumulative }); if (ts.points.length > 120) ts.points = ts.points.slice(-120); r = ts; }
      else if (name === 'segment_attendance') r = E.segment(S.ds, { dimension: String(inp.dimension), campaign_id: inp.campaign_id || undefined, as_of: dateArg(inp.as_of) });
      else if (name === 'find_people') r = E.findPeople(S.ds, { query: inp.query, limit: inp.limit });
      else if (name === 'calculate') r = E.calculate(inp.expression);
      else if (name === 'simulate_budget_shift') { const d = dateArg(inp.as_of); const s = d === S.asOf ? S.snap : E.compute(S.ds, d); r = E.budgetShift(S.ds, s, inp); }
      else if (name === 'list_tasks') { r = { as_of: S.asOf, tasks: Object.entries(Store.data.tasks).filter(([, t]) => (!inp.status || (inp.status === 'open' ? t.status !== 'done' : t.status === inp.status)) && (!inp.campaign_id || t.campaign_id === inp.campaign_id) && (!inp.owner || (t.owner || '').toLowerCase().includes(String(inp.owner).toLowerCase()))).map(([id, t]) => ({ id, title: t.title, owner: t.owner, due: t.due, overdue: t.status !== 'done' && !!t.due && t.due < S.asOf, priority: t.priority, status: t.status, campaign: t.campaign_id ? cname(t.campaign_id) : null, evidence: t.evidence, source: t.source })) }; r.count = r.tasks.length; }
      else if (name === 'propose_task' || name === 'propose_task_update' || name === 'propose_campaign_change') r = this.propose(name, inp);
      else throw new Error('unknown tool');
      note.textContent += ' ✓'; return r;
    } catch (e) { note.textContent += ' — error: ' + e.message; throw e; }
  },
  propose(kind, inp) {
    if (kind === 'propose_task_update' && !Store.data.tasks[inp.task_id]) throw new Error('No task with id ' + inp.task_id + '; call list_tasks for ids.');
    if (kind === 'propose_campaign_change' && !S.ds.campaigns.find(c => c.id === inp.campaign_id)) throw new Error('Unknown campaign_id ' + inp.campaign_id);
    if (inp.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(inp.due_date)) throw new Error('due_date must be YYYY-MM-DD');
    const id = uid('P'); this.props[id] = { kind, inp, state: 'pending' }; addPropCard(id);
    return { status: 'awaiting_user_confirmation', proposal_id: id, note: 'A card is shown to the user with Confirm and Dismiss. Nothing has changed yet.' };
  },
  async confirm(id) {
    const p = this.props[id]; if (!p || p.state !== 'pending') return; const i = p.inp;
    try {
      if (p.kind === 'propose_task') { const tid = uid('T'); await Store.set('tasks', tid, { title: i.title, owner: i.owner || (S.ds.campaigns.find(c => c.id === i.campaign_id) || {}).owner || '', due: i.due_date || E.addDays(S.asOf, 3), priority: i.priority || 'medium', status: 'todo', campaign_id: i.campaign_id || '', evidence: i.rationale, source: 'AI analyst', created_at: nowIso(), updated_at: nowIso() }); p.result = 'Task created'; logAction('task', 'Created from analyst: ' + i.title, 'AI analyst, confirmed by user'); }
      else if (p.kind === 'propose_task_update') { const t = Store.data.tasks[i.task_id]; const upd = { ...t, updated_at: nowIso() }; if (i.status) upd.status = i.status; if (i.owner) upd.owner = i.owner; if (i.due_date) upd.due = i.due_date; if (i.priority) upd.priority = i.priority; await Store.set('tasks', i.task_id, upd); p.result = 'Task updated'; logAction('task', 'Updated from analyst: ' + t.title, 'AI analyst, confirmed by user'); }
      else { const prev = Store.data.campaignEdits[i.campaign_id] || {}; const f = { ...(prev.fields || {}) }; if (i.status) f.status = i.status; if (i.owner) f.owner = i.owner; if (i.planned_budget_inr != null) f.planned_budget = Math.round(+i.planned_budget_inr); if (i.notes) f.notes = i.notes; await Store.set('campaignEdits', i.campaign_id, { ...prev, fields: f, at: nowIso() }); p.result = 'Campaign updated'; logAction('campaign', `Analyst change to ${cname(i.campaign_id)}: ${JSON.stringify(f)}`, 'AI analyst, confirmed by user'); }
      p.state = 'done'; this.turns.push({ role: 'user', content: `(App note: the user confirmed proposal ${id} — ${p.result}.)` }); toast(p.result); renderMsgs();
    } catch (e) { toast('Could not apply: ' + (e.message || e.code)); }
  },
  dismiss(id) { const p = this.props[id]; if (p) { p.state = 'dismissed'; this.turns.push({ role: 'user', content: `(App note: the user dismissed proposal ${id}.)` }); renderMsgs(); } }
};
function propText(p) {
  const i = p.inp;
  if (p.kind === 'propose_task') return { t: 'Draft task', b: i.title, d: [i.owner && 'Owner ' + i.owner, i.due_date && 'due ' + fdate(i.due_date), i.priority, i.campaign_id && cname(i.campaign_id)].filter(Boolean).join(' · '), r: i.rationale };
  if (p.kind === 'propose_task_update') { const t = Store.data.tasks[i.task_id] || {}; return { t: 'Draft task update', b: t.title || i.task_id, d: ['status', 'owner', 'due_date', 'priority'].filter(k => i[k]).map(k => k.replace('_', ' ') + ' → ' + i[k]).join(' · '), r: i.rationale }; }
  return { t: 'Draft campaign change', b: cname(i.campaign_id), d: [i.status && 'status → ' + i.status, i.owner && 'owner → ' + i.owner, i.planned_budget_inr != null && 'planned budget → ' + inr(i.planned_budget_inr), i.notes && 'notes'].filter(Boolean).join(' · '), r: i.rationale };
}
const Chat = { items: [] }; // {role, text, tools:[], props:[]}
function addToolNote(name, inp) { const cur = Chat.items.at(-1); const span = document.createElement('span'); const args = Object.entries(inp || {}).filter(([k]) => !['rationale', 'notes'].includes(k)).map(([k, v]) => k + '=' + (typeof v === 'object' ? JSON.stringify(v) : v)).join(', '); span.textContent = 'Used ' + name + (args ? ' (' + args.slice(0, 90) + ')' : ''); if (cur) cur.tools.push(span.textContent); return { set textContent(v) { span.textContent = v; if (cur) cur.tools[cur.tools.length - 1] = v; renderMsgs(); }, get textContent() { return span.textContent; } }; }
function addPropCard(id) { const cur = Chat.items.at(-1); if (cur) cur.props.push(id); renderMsgs(); }
function md(src) {
  const lines = esc(src).split('\n'); let html = '', list = null, table = [];
  const inline = t => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|\s)\*(?!\s)(.+?)\*(?=\s|$|[.,;:])/g, '$1<i>$2</i>');
  const flushList = () => { if (list) { html += `</${list}>`; list = null; } };
  const flushTable = () => { if (table.length) { const rows = table.filter(r => !/^\s*\|?\s*:?-{2,}/.test(r)); html += '<table>' + rows.map((r, i) => '<tr>' + r.replace(/^\s*\||\|\s*$/g, '').split('|').map(c => i ? `<td>${inline(c.trim())}</td>` : `<th>${inline(c.trim())}</th>`).join('') + '</tr>').join('') + '</table>'; table = []; } };
  for (const l of lines) {
    if (/^\s*\|.*\|\s*$/.test(l)) { flushList(); table.push(l); continue; } else flushTable();
    let m;
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { flushList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { flushList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^#{1,4}\s+(.*)/))) { flushList(); html += `<h4>${inline(m[1])}</h4>`; }
    else if (!l.trim()) flushList();
    else { flushList(); html += `<p>${inline(l)}</p>`; }
  }
  flushList(); flushTable(); return html;
}
const SUGGESTIONS = ['Demo: as of 15 March, find our weakest campaign, size a budget shift and draft a task', 'How are we tracking against the goals?', 'What changed this week and why?', 'Which campaign should we cut, and where should the money go?', 'Where is the biggest funnel bottleneck?', 'Did nurture emails improve show-up?', 'What share of attendees were women?', 'Draft tasks for the two most urgent fixes'];
function renderMsgs() {
  const box = $('#msgs'); if (!box) return;
  if (!Chat.items.length) {
    box.innerHTML = `<div class="empty"><p><b>Ask about this campaign's data.</b> Answers come from tools that run the same engine as the dashboard, at the date you have selected (${fdate(S.asOf)}).</p>${Analyst.provider.kind === 'none' ? `<p>No AI model is connected here. Inside claude.ai the analyst uses Claude; elsewhere deploy with the Gemini proxy or add a key.</p><button class="btn ghost small" data-act="aiSettings">AI settings</button>` : ''}</div>`;
  } else box.innerHTML = Chat.items.map(m => m.role === 'user' ? `<div class="msg u">${esc(m.text)}</div>` : `<div class="msg a">${m.tools.length ? `<div class="tools">${m.tools.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}${m.text ? md(m.text) : `<p class="thinking">${esc(m.status || 'Thinking…')}</p>`}${m.props.map(pid => { const p = Analyst.props[pid]; if (!p) return ''; const x = propText(p); return `<div class="prop ${p.state !== 'pending' ? 'done' : ''}"><div class="pt">${esc(x.t)}</div><div class="pb">${esc(x.b)}</div>${x.d ? `<div class="small">${esc(x.d)}</div>` : ''}<div class="small muted" style="margin:4px 0 8px">${esc(x.r || '')}</div>${p.state === 'pending' ? `<div class="flex"><button class="btn small" data-act="confirmProp" data-id="${pid}">Confirm</button><button class="btn ghost small" data-act="dismissProp" data-id="${pid}">Dismiss</button></div>` : `<div class="small"><b>${esc(p.state === 'done' ? p.result : 'Dismissed')}</b></div>`}</div>`; }).join('')}${m.error ? `<p class="small" style="color:var(--brick)">${esc(m.error)}</p>` : ''}</div>`).join('');
  box.scrollTop = box.scrollHeight;
  $('#sugs').innerHTML = Analyst.busy ? '' : SUGGESTIONS.filter((_, i) => Chat.items.length ? (i > 0 && i < 4) : true).map(q => `<button type="button" class="chip" data-act="sug" data-q="${esc(q)}">${esc(q)}</button>`).join('');
  $('#send').textContent = Analyst.busy ? 'Stop' : 'Send';
}
function openChat() { $('#drawer').classList.add('open'); setTimeout(() => $('#q').focus(), 50); renderMsgs(); }
$('#openChat').onclick = openChat; $('#closeChat').onclick = () => $('#drawer').classList.remove('open');
$('#clearChat').onclick = () => { if (Analyst.busy) return; Chat.items = []; Analyst.turns = []; renderMsgs(); };
$('#composer').onsubmit = e => { e.preventDefault(); if (Analyst.busy) { Analyst.ctl && Analyst.ctl.abort(); return; } const q = $('#q').value.trim(); if (q) { $('#q').value = ''; ask(q); } };
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer').requestSubmit(); } });

async function ask(q) {
  if (Analyst.busy) return;
  if (Analyst.provider.kind === 'none') { Chat.items.push({ role: 'user', text: q, tools: [], props: [] }, { role: 'assistant', text: 'No AI model is connected in this view, so I cannot answer free-form questions here. The Overview, Campaigns and Decide tabs show the same analysis computed by fixed rules. Open AI settings to connect Gemini, or open this app inside claude.ai to use Claude.', tools: [], props: [] }); renderMsgs(); return; }
  Analyst.busy = true;
  Chat.items.push({ role: 'user', text: q, tools: [], props: [] });
  const cur = { role: 'assistant', text: '', tools: [], props: [], status: 'Thinking…' }; Chat.items.push(cur); renderMsgs();
  Analyst.turns.push({ role: 'user', content: q });
  const turns = Analyst.turns.slice(-16); if (turns[0] && turns[0].role !== 'user') turns.shift();
  try {
    const text = Analyst.provider.kind === 'claude' ? await askClaude(turns, cur) : await askGemini(turns, cur);
    cur.text = text; Analyst.turns.push({ role: 'assistant', content: text });
  } catch (e) {
    const code = e && e.code;
    cur.text = (e && e.text) || cur.text;
    cur.error = code === 'cancelled' ? 'Stopped.' : code === 'not_granted' ? 'Claude access was not allowed for this page.' : code === 'rate_limited' ? 'Rate limited: try again in a minute.' : 'The analyst could not finish: ' + ((e && (e.message || code)) || 'unknown error') + '. Try again or rephrase.';
    Analyst.turns.pop();
  } finally { Analyst.busy = false; cur.status = ''; renderMsgs(); }
}
async function askClaude(turns, cur) {
  const sample = Analyst.sample; Analyst.ctl = new AbortController();
  const input = [{ role: 'user', content: Analyst.rules() + '\n\n' + Analyst.contextBlock() }, ...turns];
  const opts = { cache: false, signal: Analyst.ctl.signal, modelTier: $('#tier').value, onText: ({ text }) => { cur.text = text; renderMsgs(); } };
  if (Analyst.provider.tools) opts.tools = TOOL_DEFS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, execute: inp => Analyst.runTool(t.name, inp) }));
  else input[0].content += '\n\nTOOLS ARE UNAVAILABLE IN THIS VIEW. Full data you may use:\n' + JSON.stringify({ overview: overviewFor(S.asOf), campaigns: S.snap.campaigns.map(slimCamp) }) + '\nYou cannot create tasks here; tell the user to use the Tasks tab.';
  const r = await sample(input, opts);
  return r.text + (r.truncated ? '\n\n*(Answer cut short — ask for less at a time.)*' : '');
}
function geminiSchema(s) { if (!s || typeof s !== 'object') return s; const o = {}; for (const k of ['type', 'description', 'enum', 'required']) if (s[k] !== undefined) o[k] = s[k]; if (s.properties) { o.properties = {}; for (const [k, v] of Object.entries(s.properties)) o.properties[k] = geminiSchema(v); } if (s.items) o.items = geminiSchema(s.items); return o; }
async function askGemini(turns, cur) {
  Analyst.ctl = new AbortController();
  const model = (() => { try { return localStorage.getItem('cfgc.geminiModel') || 'gemini-2.5-flash'; } catch (e) { return 'gemini-2.5-flash'; } })();
  const url = Analyst.provider.via === 'proxy' ? 'api/gemini?model=' + encodeURIComponent(model) : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(Analyst.provider.key)}`;
  const contents = []; for (const t of turns) { const role = t.role === 'assistant' ? 'model' : 'user'; if (contents.length && contents.at(-1).role === role) contents.at(-1).parts[0].text += '\n' + t.content; else contents.push({ role, parts: [{ text: t.content }] }); }
  const body = { systemInstruction: { parts: [{ text: Analyst.rules() + '\n\n' + Analyst.contextBlock() }] }, tools: [{ functionDeclarations: TOOL_DEFS.map(t => ({ name: t.name, description: t.description, parameters: geminiSchema(t.inputSchema) })) }], generationConfig: { temperature: 0.2 } };
  for (let round = 0; round < 8; round++) {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, contents }), signal: Analyst.ctl.signal });
    const j = await res.json(); if (!res.ok) throw new Error((j.error && j.error.message) || 'Gemini HTTP ' + res.status);
    const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const calls = parts.filter(p => p.functionCall);
    const text = parts.filter(p => p.text).map(p => p.text).join('');
    if (!calls.length) return text || 'No answer was returned.';
    if (text) { cur.text = text; renderMsgs(); }
    contents.push({ role: 'model', parts });
    const responses = [];
    for (const c of calls) { let result; try { result = await Analyst.runTool(c.functionCall.name, c.functionCall.args || {}); } catch (e) { result = { error: e.message }; } responses.push({ functionResponse: { name: c.functionCall.name, response: { result } } }); }
    contents.push({ role: 'user', parts: responses });
  }
  return 'I needed too many steps for this question; please narrow it.';
}
function aiSettings() {
  let key = '', model = 'gemini-2.5-flash'; try { key = localStorage.getItem('cfgc.geminiKey') || ''; model = localStorage.getItem('cfgc.geminiModel') || model; } catch (e) {}
  openDialog('AI settings', `<p class="small">Current: <b>${esc(Analyst.provider.label)}</b>. Inside claude.ai the analyst uses Claude automatically. When this page is deployed elsewhere, it uses the <code>/api/gemini</code> proxy if present, or a Gemini API key saved only in this browser.</p>
<div class="field"><label for="gk">Gemini API key (optional)</label><input id="gk" type="password" autocomplete="off" value="${esc(key)}"></div><div class="field"><label for="gm">Gemini model</label><input id="gm" value="${esc(model)}"></div>`,
  [['Cancel', 'ghost', closeDialog], ['Save', '', async () => { try { const k = $('#gk').value.trim(); if (k) localStorage.setItem('cfgc.geminiKey', k); else localStorage.removeItem('cfgc.geminiKey'); localStorage.setItem('cfgc.geminiModel', $('#gm').value.trim() || 'gemini-2.5-flash'); } catch (e) { toast('Browser storage unavailable'); } closeDialog(); await Analyst.init(); }]]);
}

/* ================= boot ================= */
(async () => {
  const h = location.hash.slice(1); if (TABS.some(t => t[0] === h)) S.tab = h;
  try {
    const src = await (await fetch('data/source.json')).json();
    S.base = E.prepare(src);
  } catch (e) { $('#main').innerHTML = '<p class="empty">Could not load data/source.json. Serve the folder over HTTP (see README).</p>'; return; }
  let pend = null; Store.onChange(() => { if (pend) return; pend = requestAnimationFrame(() => { pend = null; render(); }); });
  render();
  Store.init().then(render);
  Analyst.init();
})();
}
