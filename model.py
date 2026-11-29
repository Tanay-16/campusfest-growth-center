"""CampusFest 2027 Mumbai - attendee growth model (Challenge A).
2025 rates are computed from the supplied Attendee_Dataset.xlsx (deduplicated, external people only).
Every other parameter is a planning ASSUMPTION and is labelled as such in the README."""
import json

F25 = {  # identified external people, registrations, verified visitors, net spend INR (2025 dataset)
 'Campus Ambassadors':   dict(people=600, regs=520, vis=390, spend=42000),
 'College Partnerships': dict(people=500, regs=450, vis=385, spend=31000),
 'Community Groups':     dict(people=250, regs=200, vis=165, spend=16000),
 'Creator Partners':     dict(people=490, regs=350, vis=175, spend=59000),
 'Organic Search':       dict(people=290, regs=250, vis=195, spend=14000),
 'Paid Social':          dict(people=960, regs=680, vis=340, spend=93000),
 'Student Referrals':    dict(people=410, regs=350, vis=275, spend=19000),
}
TOTAL_VIS25, SPEND25, WALKIN25 = 2050, 274000, 125
BUDGET = 300000
INFL = 1.10   # ASSUMPTION: unit media / partner costs +10% vs 2025

def r(*cs):
    p = sum(F25[c]['people'] for c in cs); g = sum(F25[c]['regs'] for c in cs)
    v = sum(F25[c]['vis'] for c in cs); s = sum(F25[c]['spend'] for c in cs)
    return dict(reg=g/p, show=v/g, cpl=s/p*INFL)

def model(s):
    L = []
    def line(idea, budget, rr, cpl_mult, show_up):
        ppl = budget / (rr['cpl'] * cpl_mult)
        regs = ppl * rr['reg']
        vis = regs * min(0.95, rr['show'] + show_up)
        L.append(dict(idea=idea, people=ppl, regs=regs, vis=vis, cost=budget))
    # 1 Contingent League = College Partnerships + Community Groups mechanics, scaled to Mumbai colleges/clubs
    line('Contingent League', s['b_contingent'], r('College Partnerships', 'Community Groups'), s['contingent_cpl_mult'], s['contingent_show'])
    # 4 Ambassador 2.0 - in non-partner colleges (no double counting with #1)
    line('Ambassador 2.0', s['b_amb'], r('Campus Ambassadors'), s['amb_cpl_mult'], s['amb_show'])
    # 5 Discovery - fest listing platforms + SEO + competition listings
    line('Discovery + SEO', s['b_disc'], r('Organic Search'), s['disc_cpl_mult'], s['engine_show'])
    # Paid social + micro-creators, retargeting warm audiences only (deprioritised)
    line('Paid retargeting', s['b_paid'], r('Paid Social', 'Creator Partners'), 1.0, s['engine_show'])
    base_regs = sum(x['regs'] for x in L)
    # 2 Squad Pass: k = referred registrations per non-referral registration (2025 k = 350/2450 = 0.143)
    rr = r('Student Referrals')
    regs = base_regs * s['k']; vis = regs * min(0.95, rr['show'] + s['squad_show'])
    L.append(dict(idea='Squad Pass', people=regs/rr['reg'], regs=regs, vis=vis, cost=vis * s['squad_reward']))
    # 3 Show-up Engine: recover abandoned registration starts (2025: 700 identified never registered = 20%)
    ident = sum(x['people'] for x in L)
    rec = ident * 0.20 * s['abandon_recovery']
    L.append(dict(idea='Show-up Engine', people=0, regs=rec, vis=rec * 0.75, cost=s['b_engine']))
    reg_vis = sum(x['vis'] for x in L)
    walk = reg_vis * s['walkin_share']
    L.append(dict(idea='Walk-ins', people=walk, regs=0, vis=walk, cost=0))
    t = {k: sum(x[k] for x in L) for k in ['people', 'regs', 'vis', 'cost']}
    t['reg_vis'] = reg_vis
    t['show_rate'] = reg_vis / t['regs']
    t['reserve'] = BUDGET - t['cost']
    return L, t

BASE = dict(b_contingent=150000, contingent_cpl_mult=1.0, contingent_show=0.03,
            b_amb=50000, amb_cpl_mult=1.0, amb_show=0.05,
            b_disc=20000, disc_cpl_mult=1.0, engine_show=0.05,
            b_paid=15000, k=0.30, squad_show=0.04, squad_reward=30,
            abandon_recovery=0.15, b_engine=20000, walkin_share=0.06)
STRETCH = dict(BASE, contingent_cpl_mult=0.75, contingent_show=0.06,   # fixed per-college cost amortised over bigger contingents
               amb_cpl_mult=0.85, amb_show=0.10, disc_cpl_mult=0.6, engine_show=0.12,
               k=0.50, squad_show=0.08, squad_reward=25, abandon_recovery=0.30, walkin_share=0.06)
OFF = {'Contingent League': dict(b_contingent=0), 'Squad Pass': dict(k=0.143, squad_show=0),
       'Show-up Engine': dict(contingent_show=0, amb_show=0, engine_show=0, squad_show=0, abandon_recovery=0, b_engine=0),
       'Ambassador 2.0': dict(b_amb=0), 'Discovery + SEO': dict(b_disc=0)}

def capacity(vis):
    day_visits = vis * (2775/2050)       # 2025: 1430 day-1 + 1345 day-2 person-days per unique visitor
    peak_day = day_visits * 1430/2775
    peak_hour = peak_day * 351/2050       # 2025 busiest first-entry hour share
    return dict(day_visits=day_visits, peak_day=peak_day, peak_hour=peak_hour, lanes=peak_hour/150)

if __name__ == '__main__':
    out = {}
    for name, s in [('base', BASE), ('stretch', STRETCH)]:
        L, t = model(s)
        print(f'== {name}')
        for x in L: print(f"  {x['idea']:<20} people {x['people']:6.0f} regs {x['regs']:6.0f} vis {x['vis']:6.0f} cost {x['cost']:7.0f}")
        print(f"  TOTAL people {t['people']:.0f} regs {t['regs']:.0f} vis {t['vis']:.0f} cost {t['cost']:.0f} reserve {t['reserve']:.0f} Rs/vis {t['cost']/t['vis']:.0f} show {t['show_rate']:.3f}")
        print('  capacity', {k: round(v) for k, v in capacity(t['vis']).items()})
        inc = {}
        for k, off in OFF.items():
            _, t2 = model(dict(s, **off)); inc[k] = t['vis'] - t2['vis']
        print('  incremental', {k: round(v) for k, v in inc.items()})
        out[name] = dict(lines=L, total=t, incremental=inc, capacity=capacity(t['vis']))
    print({c: {k: round(v, 3) for k, v in r(c).items()} for c in F25})
    json.dump(out, open('model_out.json', 'w'), indent=1, default=float)
