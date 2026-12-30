// Offline guard for the new KOS-110 tests. Any attempt to reach the network fails the test.
import { afterEach, beforeEach } from 'vitest'

export const attempts: string[] = []
const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const
const saved: Record<string, unknown> = {}

export function installNetworkTrap(): void {
  beforeEach(() => {
    attempts.length = 0
    const g = globalThis as Record<string, unknown>
    for (const n of names) {
      saved[n] = g[n]
      g[n] = function trapped(...args: unknown[]) {
        attempts.push(`${n}(${String(args[0])})`)
        throw new Error(`Unmocked network call: ${n}`)
      }
    }
    saved.sendBeacon = navigator.sendBeacon
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: (u: string) => {
        attempts.push(`sendBeacon(${u})`)
        throw new Error('Unmocked network call: sendBeacon')
      },
    })
  })
  afterEach(() => {
    const g = globalThis as Record<string, unknown>
    for (const n of names) g[n] = saved[n]
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: saved.sendBeacon })
    if (attempts.length) throw new Error(`Network attempts: ${attempts.join(', ')}`)
  })
}

/** A synthetic prospect used only by tests. Not a real business. */
export const EXAMPLE_KITCHEN = {
  slug: 'example-kitchen-co',
  business: {
    name: 'Example Kitchen Co',
    owner_first_name: 'Sam',
    city: 'Exampleville',
    metro: 'Example Metro',
    phone_display: '(555) 010-0199',
    service_area: ['Exampleville', 'Testtown'],
    specialties: ['kitchen'],
    rating: 4.7,
    review_count: 55,
  },
  meta: { is_sample: true },
  modules: ['all'],
}
