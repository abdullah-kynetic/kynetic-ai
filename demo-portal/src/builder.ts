import { BUNDLED, RAW_FILES, toB64 } from './data'
import { esc } from './html'
import { REGISTRY } from './modules'
import { MODULE_IDS, parseProspect, type ModuleId } from './schema'

/** Internal builder: tick systems, paste or upload a prospect JSON, get demo links. Not linked from anywhere. */
export function renderBuilder(): HTMLElement {
  const el = document.createElement('div')
  el.className = 'builder'
  const origin = location.origin
  el.innerHTML = `
  <h1>Demo builder <small>internal, not linked</small></h1>
  <p class="muted">Nothing here is sent or saved. The JSON stays in this browser tab.</p>
  <div class="b-grid">
    <section class="card"><header class="card-h"><span>1. Prospect values</span></header><div class="card-b">
      <div class="row-actions">${Object.keys(BUNDLED).map((s) => `<button class="btn" data-sample="${esc(s)}">Load ${esc(s)}</button>`).join('')}
      <label class="btn">Upload JSON<input type="file" id="b-file" accept="application/json,.json" hidden></label></div>
      <textarea id="b-json" rows="18" spellcheck="false" aria-label="Prospect JSON" placeholder='Paste the prospect JSON here'></textarea>
      <div id="b-issues" class="issues" aria-live="polite"></div></div></section>
    <section class="card"><header class="card-h"><span>2. Systems to show</span></header><div class="card-b">
      <div class="checks">${MODULE_IDS.map((id) => `<label class="check"><input type="checkbox" value="${id}"> <b>${esc(REGISTRY[id].label)}</b><small>${esc(REGISTRY[id].blurb)}</small></label>`).join('')}</div>
      <div class="row-actions"><button class="btn" id="b-core">Tick all core</button><button class="btn" id="b-none">Clear</button></div></div></section>
  </div>
  <section class="card"><header class="card-h"><span>3. Links</span></header><div class="card-b" id="b-links"><p class="muted">Load a prospect to see links.</p></div></section>`
  const ta = el.querySelector<HTMLTextAreaElement>('#b-json')!
  const issues = el.querySelector<HTMLElement>('#b-issues')!
  const links = el.querySelector<HTMLElement>('#b-links')!
  const checks = [...el.querySelectorAll<HTMLInputElement>('.checks input')]

  const ticked = () => checks.filter((c) => c.checked).map((c) => c.value as ModuleId)
  const setTicks = (ids: string[]) => checks.forEach((c) => (c.checked = ids.includes(c.value)))

  const row = (label: string, url: string) =>
    `<div class="link-row"><b>${esc(label)}</b><input readonly value="${esc(url)}" aria-label="${esc(label)}"><button class="btn" data-copy="${esc(url)}">Copy</button><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Open</a></div>`

  const update = (fromJson: boolean) => {
    let raw: unknown
    try {
      raw = JSON.parse(ta.value)
    } catch {
      issues.innerHTML = ta.value.trim() ? '<p class="bad">That is not valid JSON.</p>' : ''
      links.innerHTML = '<p class="muted">Load a prospect to see links.</p>'
      return
    }
    const r = parseProspect(raw)
    if (!r.ok || !r.prospect) {
      issues.innerHTML = `<p class="bad">Cannot use this file: ${esc(r.issues.map((i) => i.message).join('; '))}</p>`
      links.innerHTML = ''
      return
    }
    const p = r.prospect
    if (fromJson) setTicks(p.modules)
    issues.innerHTML = r.issues.length
      ? `<p><b>${r.issues.length} note${r.issues.length === 1 ? '' : 's'}</b> (fixed with a fallback):</p><ul>${r.issues.map((i) => `<li><code>${esc(i.path)}</code> ${esc(i.message)}</li>`).join('')}</ul>`
      : '<p class="ok">All values are valid.</p>'
    const mods = ticked()
    const same = mods.length === p.modules.length && mods.every((m) => p.modules.includes(m))
    const showQ = mods.length && !same ? `show=${mods.join(',')}` : ''
    const q = (extra: string[]) => {
      const all = [showQ, ...extra].filter(Boolean).join('&')
      return all ? '?' + all : ''
    }
    const portable = toB64(JSON.stringify({ ...JSON.parse(ta.value), modules: mods.length ? mods : p.modules }))
    const d = `${origin}/d/${p.slug}`
    links.innerHTML =
      (BUNDLED[p.slug] ? '' : '<p class="muted">This prospect is not bundled yet. Use the portable links, or commit the JSON to <code>demo-portal/src/prospects/</code> and redeploy to get short links.</p>') +
      row('Demo link (short)', d + q([])) +
      row('Loom mode (short)', d + q(['loom=1'])) +
      row('Demo link (portable)', `${d}?data=${portable}`) +
      row('Loom mode (portable)', `${d}?data=${portable}&loom=1`) +
      row('Public site template', `${origin}/site/${p.slug}${BUNDLED[p.slug] ? '' : '?data=' + portable}`) +
      `<div class="row-actions"><button class="btn" id="b-dl">Download JSON</button></div>`
    el.querySelector('#b-dl')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ ...JSON.parse(ta.value), modules: mods.length ? mods : p.modules }, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${p.slug}.json`
      a.click()
      URL.revokeObjectURL(a.href)
    })
  }

  ta.addEventListener('input', () => update(true))
  checks.forEach((c) => c.addEventListener('change', () => update(false)))
  el.querySelector('#b-core')!.addEventListener('click', () => { setTicks(MODULE_IDS.filter((m) => m !== 'full_seo')); update(false) })
  el.querySelector('#b-none')!.addEventListener('click', () => { setTicks([]); update(false) })
  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    if (t.dataset.copy) void navigator.clipboard?.writeText(t.dataset.copy)
    const s = t.dataset.sample
    if (s) {
      const file = Object.values(RAW_FILES).find((r) => (r as { slug?: string }).slug === s)
      if (file) {
        ta.value = JSON.stringify(file, null, 2)
        update(true)
      }
    }
  })
  el.querySelector<HTMLInputElement>('#b-file')!.addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]
    if (!f) return
    if (f.size > 1_000_000) {
      issues.innerHTML = '<p class="bad">That file is over 1 MB. A prospect file should be a few KB.</p>'
      return
    }
    ta.value = await f.text()
    update(true)
  })
  return el
}
