import './styles.css'
import { renderBuilder } from './builder'
import { renderDemo } from './app'
import { loadProspect } from './data'
import { renderSite, mountSite } from './site'
import { brandVars } from './brand'

const app = document.getElementById('app')!

function notFound(msg = 'This demo link is not available.') {
  document.title = 'Demo not found'
  app.innerHTML = ''
  const d = document.createElement('div')
  d.className = 'nf'
  const h = document.createElement('h1')
  h.textContent = 'Demo not found'
  const p = document.createElement('p')
  p.textContent = msg
  d.append(h, p)
  app.appendChild(d)
}

export function route(): void {
  const { pathname, search } = location
  const q = new URLSearchParams(search)
  const parts = pathname.split('/').filter(Boolean)
  app.innerHTML = ''
  if (parts[0] === 'builder' && parts.length === 1) {
    document.title = 'Demo builder'
    app.appendChild(renderBuilder())
    return
  }
  if ((parts[0] === 'd' || parts[0] === 'site') && parts.length === 2) {
    const r = loadProspect(decodeURIComponent(parts[1]!), q.get('data'))
    if (!r?.prospect) return notFound()
    const p = r.prospect
    document.title = `${p.business.name} · ${parts[0] === 'd' ? 'Demo' : 'Site'}`
    if (parts[0] === 'd') {
      app.appendChild(renderDemo(p, q.get('show'), q.get('loom') === '1').root)
    } else {
      const wrap = document.createElement('div')
      wrap.innerHTML = renderSite(p).value
      app.appendChild(wrap)
      wrap.setAttribute('style', brandVars(p))
      mountSite(wrap)
    }
    return
  }
  notFound('Nothing to show here.')
}
route()
