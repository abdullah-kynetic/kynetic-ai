import { html, money } from '../html'
import { facts, PEOPLE, jobs } from '../sample'
import { bars, bubbles, card, moduleHead, sampleNote, table, tag, tiles } from '../ui'
import type { DemoModule } from './types'

export const speedToLead: DemoModule = {
  id: 'speed_to_lead',
  label: 'Speed to lead',
  blurb: 'Missed-call text-back and inbound AI answering, so no lead waits.',
  render({ p }) {
    const f = facts(p)
    const msgs = [
      { dir: 'sys' as const, text: 'Missed call · 6:42 PM · (555) 010-0199' },
      { dir: 'out' as const, text: `Hi, this is ${f.biz}. Sorry we missed you! Is this about a ${f.spec} project? Reply here and we will get you a time.`, meta: 'Auto text-back · 8 seconds later' },
      { dir: 'in' as const, text: `Yes, we want to redo our ${f.spec}. Can someone come look at it?` },
      { dir: 'out' as const, text: `Absolutely. ${f.owner === 'there' ? 'We' : f.owner} can visit Thursday 10am or Friday 2pm. Which works?`, meta: 'AI draft · confidence high · owner notified' },
      { dir: 'in' as const, text: 'Thursday 10am' },
      { dir: 'out' as const, text: `Booked: Thursday 10:00 AM. You will get a reminder the day before. Reply here any time.`, meta: 'Calendar hold created (sample)' },
    ]
    const leadRows = PEOPLE.slice(0, 5).map((n, i) => [
      n,
      jobs(f.spec)[i] ?? f.spec,
      ['Missed call', 'Web form', 'Missed call', 'Inbound call', 'Web form'][i] ?? '',
      ['8 sec', '14 sec', '9 sec', 'live', '11 sec'][i] ?? '',
      i === 3 ? tag('AI answered', 'blue') : tag(i === 1 ? 'Appointment set' : 'Replied', i === 1 ? 'green' : 'gray'),
    ])
    return html`${moduleHead('Speed to lead', 'A missed call becomes a conversation in seconds. When the phone rings and nobody can pick up, the AI answers, asks the right questions and books the visit.')}
      ${tiles([
        { label: 'Median first reply', value: '9 sec', note: 'sample' },
        { label: 'Missed calls caught', value: `${f.missed} / ${f.missed}`, note: 'sample month' },
        { label: 'Visits booked', value: String(Math.max(3, Math.round(f.missed * 0.4))), note: 'sample month' },
      ])}
      <div class="cols">
        ${card('Missed-call text-back', html`${bubbles(msgs, 'chat-replay')}<div class="row-actions"><button class="btn" id="replay">Replay</button></div>`, tag('Stub mode: nothing is sent', 'gray'))}
        ${card('Inbound AI answering', html`<div class="transcript"><p><b>Caller:</b> Hi, I am looking at redoing my ${f.spec}.</p><p><b>AI:</b> Happy to help. Thanks for calling ${f.biz}. What is the address, and roughly when would you like to start?</p><p><b>Caller:</b> Around ${f.city}. Maybe in the spring.</p><p><b>AI:</b> We serve ${f.area.slice(0, 3).join(', ')}. Let me get a free visit on the calendar. Does Thursday morning work?</p></div><p class="muted">Calls are summarized and sent to ${f.owner === 'there' ? 'the owner' : f.owner} with the caller's details. A human takes over on request.</p>`, tag('Sample transcript', 'blue'))}
      </div>
      ${card('Voice demo', p.voice_demo.enabled && p.voice_demo.test_number_display
        ? html`<p>Call the test line to hear the AI answer as ${f.biz}: <b>${p.voice_demo.test_number_display}</b></p><p class="muted">Test line for prospect demos only. It is never the live ${f.biz} number.</p>`
        : html`<div class="voice-ph"><div class="voice-bar" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div><b>Sample call recording</b><p class="muted">No test line is set up for this prospect yet. The AI answering call above is shown as a written transcript.</p></div></div>`, tag(p.voice_demo.enabled ? 'Test line' : 'Not recorded yet', 'gray'))}
      ${card('Latest leads', table(['Lead', 'Project', 'Source', 'First reply', 'Status'], leadRows))}
      ${sampleNote()}`
  },
  mount(root) {
    const btn = root.querySelector<HTMLButtonElement>('#replay')
    const chat = root.querySelector<HTMLElement>('#chat-replay')
    if (!btn || !chat) return
    btn.addEventListener('click', () => {
      chat.classList.remove('play')
      void chat.offsetWidth
      chat.classList.add('play')
    })
  },
}

export const quoteFollowUp: DemoModule = {
  id: 'quote_follow_up',
  label: 'Quote follow-up',
  blurb: 'Estimate reminders that go out until the customer decides.',
  render({ p }) {
    const f = facts(p)
    const vals = [0.9, 1.2, 0.7, 1.5, 1.0, 0.8].map((m) => Math.round((f.avg * m) / 500) * 500)
    const steps = ['Day 2 reminder due', 'Day 5 check-in sent', 'Day 9 last nudge due', 'Replied: wants revised price', 'Day 5 check-in due', 'Day 2 reminder sent']
    const stat: ('orange' | 'blue' | 'green' | 'yellow')[] = ['orange', 'blue', 'orange', 'green', 'yellow', 'blue']
    const rows = PEOPLE.slice(0, 6).map((n, i) => [n, jobs(f.spec)[i] ?? f.spec, money(vals[i] ?? f.avg), `${[1, 5, 8, 6, 4, 2][i]} days ago`, tag(steps[i] ?? '', stat[i] ?? 'gray')])
    const open = vals.reduce((a, b) => a + b, 0)
    return html`${moduleHead('Quote follow-up', 'Most estimates go quiet, not "no". Every quote gets a polite, personal reminder schedule, and you approve the wording once.')}
      ${tiles([
        { label: 'Open quotes', value: '6', note: 'sample' },
        { label: 'Value waiting', value: money(open), note: 'sample' },
        { label: 'Reminders queued', value: '9', note: 'sample' },
      ])}
      <div class="cols">
        ${card('Open estimates', table(['Customer', 'Project', 'Quote', 'Sent', 'Next step'], rows, { right: [2] }))}
        ${card('Estimate reminders', html`<ol class="steps"><li><b>Day 2</b> Thanks again for having us out. Any questions on the estimate?</li><li><b>Day 5</b> Quick check-in from ${f.biz}. Happy to adjust scope or timing.</li><li><b>Day 9</b> Last note from us: your quote is held through Friday. Want a call?</li></ol><p class="muted">Stops the moment the customer replies, books or says no. Quiet hours and opt-outs always respected.</p>`, tag('Stub mode', 'gray'))}
      </div>
      ${sampleNote()}`
  },
}

export const reactivation: DemoModule = {
  id: 'reactivation',
  label: 'Reactivation',
  blurb: 'Wake up old leads and past quotes. See recovered revenue.',
  render({ p }) {
    const f = facts(p)
    const months = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const vals = [0, 18, 31, 22, 40, 58].map((v) => Math.round((v * f.avg) / 100))
    const total = vals.reduce((a, b) => a + b, 0)
    return html`${moduleHead('Reactivation', 'Your own old leads and past quotes, contacted by hand-approved messages. Only people who gave their consent are included.')}
      ${tiles([
        { label: 'Dormant leads found', value: '212', note: 'sample' },
        { label: 'Replied', value: '31', note: 'sample' },
        { label: 'Recovered revenue', value: money(total), note: 'sample, 6 months' },
      ])}
      <div class="cols">
        ${card('Recovered revenue by month', html`${bars(months, vals, 'Recovered revenue by month, sample data')}<p class="muted">Sample figures. Real numbers come from jobs you confirm were won from a reactivated lead.</p>`)}
        ${card('Segments', table(['Segment', 'People', 'Message angle'], [
          ['Quoted, never booked (6 to 18 months)', '64', 'Prices changed, want an updated look?'],
          ['Inquired, never visited', '97', 'Still planning your project?'],
          ['Past customers (1 to 3 years)', '51', 'Anything else on your list this year?'],
        ]))}
      </div>
      ${card('Consent and safety', html`<ul class="plain"><li>Only your own leads who agreed to hear from you.</li><li>Every message is approved by ${f.owner === 'there' ? 'the owner' : f.owner} before the first send.</li><li>Opt-outs and quiet hours enforced. Nothing is sent in this demo.</li></ul>`)}
      ${sampleNote()}`
  },
}

export const reviewRequests: DemoModule = {
  id: 'review_requests',
  label: 'Review requests',
  blurb: 'Every finished job gets a review link. Reputation grows on its own.',
  render({ p }) {
    const f = facts(p)
    const have = f.reviews ?? 0
    const rating = f.rating
    return html`${moduleHead('Review requests', 'When a job is marked done, the customer gets a short, friendly text with your review link. Every customer gets the link, no filtering.')}
      ${tiles([
        { label: 'Google rating now', value: rating !== null ? `${rating.toFixed(1)} ★` : 'n/a', note: have ? `${have} reviews` : '' },
        { label: 'Requests this month', value: '14', note: 'sample' },
        { label: 'New reviews', value: '6', note: 'sample' },
      ])}
      <div class="cols">
        ${card('The request', html`<div class="bubble b-out solo">Hi Maria, thank you for choosing ${f.biz} for your ${f.spec}! If you were happy with our work, a quick review helps neighbors find us: <u>g.page/your-review-link</u></div><p class="muted">Sent 2 days after the final walkthrough. One gentle reminder, then it stops.</p>`)}
        ${card('Recent reviews (sample)', html`<div class="review"><b>★★★★★</b><p>"On time, tidy and the ${f.spec} looks incredible."</p><small>Maria R.</small></div><div class="review"><b>★★★★★</b><p>"Answered every question the same day."</p><small>James T.</small></div><div class="review"><b>★★★★☆</b><p>"Great work, schedule slipped a few days."</p><small>Chris L.</small></div>`)}
      </div>
      ${sampleNote('Sample reviews are made up.')}`
  },
}

export const referralRequests: DemoModule = {
  id: 'referral_requests',
  label: 'Referral requests',
  blurb: 'Happy customers asked for introductions at the right moment.',
  render({ p }) {
    const f = facts(p)
    return html`${moduleHead('Referral requests', 'Two weeks after a great review, the customer gets a short ask: know a neighbor who needs a hand? Tracked from ask to booked job.')}
      ${tiles([
        { label: 'Asks sent', value: '22', note: 'sample' },
        { label: 'Introductions', value: '5', note: 'sample' },
        { label: 'Jobs from referrals', value: '2', note: 'sample' },
      ])}
      <div class="cols">
        ${card('The ask', html`<div class="bubble b-out solo">Thanks again for the kind review, Maria! If a friend or neighbor in ${f.city} is thinking about a ${f.spec}, we would love to help them too. Just reply with their name and we will reach out gently.</div>`)}
        ${card('Referral tracker', table(['Referred by', 'New lead', 'Status'], [
          ['Maria R.', 'Neighbor, 2 streets over', tag('Visit booked', 'green')],
          ['James T.', 'Co-worker', tag('Quote sent', 'orange')],
          ['Priya K.', 'Sister', tag('Contacted', 'blue')],
        ]))}
      </div>
      ${sampleNote('Thank-you gifts or credits are your call and are never promised by the AI.')}`
  },
}
