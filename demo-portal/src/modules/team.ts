import { html, money } from '../html'
import { facts, PEOPLE, jobs } from '../sample'
import { card, moduleHead, sampleNote, table, tag, tiles } from '../ui'
import type { DemoModule } from './types'

export const managedAiTeam: DemoModule = {
  id: 'managed_ai_team',
  label: 'Managed AI team',
  blurb: 'A small team of AI roles, watched and tuned by Kynetic every week.',
  render({ p }) {
    const f = facts(p)
    const roles: [string, string, string, string][] = [
      ['Front desk', 'Answers calls and texts, books visits', 'Handed 3 calls to a human today', 'Needs your OK: after-hours price talk'],
      ['Follow-up', 'Runs quote reminders and reactivation', '9 reminders queued for tomorrow 9 AM', 'Messages approved by you'],
      ['Reputation', 'Asks for reviews and referrals', '2 requests going out after walkthroughs', 'Never filters by stars'],
      ['Reporter', 'Writes your morning summary', 'Summary ready at 6:30 AM', 'Read-only'],
      ['Ad watcher', 'Checks competitor ads weekly', 'Found 1 new competitor ad', 'Read-only, public data'],
    ]
    return html`${moduleHead('Managed AI team', `${f.biz} does not buy software. You get a small AI team that works your leads, with Kynetic reviewing its work every week.`)}
      ${tiles([{ label: 'Roles running', value: '5' }, { label: 'Human handoffs this week', value: '7', note: 'sample' }, { label: 'Weekly review', value: 'Fri 9 AM', note: 'Kynetic + you' }])}
      ${card('Your team', table(['Role', 'What it does', 'Right now', 'Guardrail'], roles.map(([a, b, c, d]) => [html`<b>${a}</b>`, b, c, tag(d, 'gray')])))}
      ${card('How it stays safe', html`<ul class="plain"><li>You approve the wording of every message type before it is used.</li><li>Prices, contracts and refunds always go to a human.</li><li>Every action is logged. Anything can be paused in one click.</li></ul>`)}
      ${sampleNote()}`
  },
}

export const morningDashboard: DemoModule = {
  id: 'morning_dashboard',
  label: 'Morning dashboard',
  blurb: 'One screen at 6:30 AM: what happened overnight and what needs you.',
  render({ p }) {
    const f = facts(p)
    const todo = [
      [`Call back ${PEOPLE[0]}`, 'Asked about price after hours', tag('Hot', 'red')],
      [`Approve reminder for ${PEOPLE[2]}`, 'Day 5 check-in', tag('Review', 'orange')],
      [`Visit at 10:00 AM: ${PEOPLE[1]}`, `${f.city}, ${jobs(f.spec)[1] ?? f.spec}`, tag('Booked', 'green')],
    ]
    return html`<div class="mod-head"><h1>Good morning${f.owner === 'there' ? '' : ', ' + f.owner}</h1><p>Here is ${f.biz} at a glance. Everything below is sample data.</p></div>
      ${tiles([
        { label: 'New leads overnight', value: '4', note: 'sample' },
        { label: 'Visits today', value: '2', note: 'sample' },
        { label: 'Quotes waiting', value: '6', note: 'sample' },
        { label: 'Pipeline value', value: money(f.avg * 6), note: 'sample' },
      ])}
      <div class="cols">
        ${card('Needs you today', table(['Action', 'Why', ''], todo))}
        ${card('Overnight activity', html`<ul class="feed"><li><b>11:48 PM</b> Text-back sent to a missed call, reply received</li><li><b>1:12 AM</b> Web form lead answered in 9 sec</li><li><b>5:30 AM</b> 3 estimate reminders queued for 9 AM</li><li><b>6:30 AM</b> This summary was written</li></ul>`)}
      </div>
      ${sampleNote()}`
  },
}

export const fullSeo: DemoModule = {
  id: 'full_seo',
  label: 'Full SEO (add-on)',
  addon: true,
  blurb: 'Optional add-on: city and service pages, Google profile, local rankings.',
  render({ p }) {
    const f = facts(p)
    const pages = f.area.slice(0, 4).map((c) => [`${f.spec[0]!.toUpperCase() + f.spec.slice(1)} remodeling in ${c}`, tag('Planned', 'blue')])
    return html`${moduleHead('Full SEO', `An add-on, priced separately. Pages and a tuned Google profile so ${f.biz} shows up when ${f.metro} homeowners search.`, 'Add-on')}
      <div class="cols">
        ${card('Service-area pages', table(['Page', 'Status'], pages))}
        ${card('Google Business Profile checklist', html`<ul class="plain"><li>Categories and services match the work you want</li><li>Photos from real projects, added weekly</li><li>Q&A and posts kept current</li><li>Review replies drafted for your approval</li></ul>`)}
      </div>
      ${sampleNote('No rankings are promised. Results depend on competition and time.')}`
  },
}
