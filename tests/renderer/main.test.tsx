import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ render: vi.fn(), createRoot: vi.fn() }))
vi.mock('react-dom/client', () => ({ createRoot: h.createRoot }))
vi.mock('../../src/renderer/src/App', () => ({ default: () => null }))

describe('renderer entry', () => {
  it('mounts <App /> into #root', async () => {
    document.body.innerHTML = '<div id="root"></div>'
    h.createRoot.mockReturnValue({ render: h.render })
    await import('../../src/renderer/src/main')
    expect(h.createRoot).toHaveBeenCalledWith(document.getElementById('root'))
    expect(h.render).toHaveBeenCalledTimes(1)
  })
})
