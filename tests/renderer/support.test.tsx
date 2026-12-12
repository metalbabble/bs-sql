import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { bsSql } from './setup'
import { api, errMsg, newId } from '../../src/renderer/src/api'
import { clearMeta, getMeta, loadMeta, useMetaVersion } from '../../src/renderer/src/metaStore'

describe('api', () => {
  it('is the preload bridge', () => {
    expect(api).toBe(bsSql)
  })

  it('errMsg strips Electron’s IPC wrapper', () => {
    expect(errMsg(new Error("Error invoking remote method 'db:list': Error: Login failed"))).toBe('Login failed')
    expect(errMsg(new Error("Error invoking remote method 'x': RequestError: Timeout"))).toBe('Timeout')
    expect(errMsg(new Error("Error invoking remote method 'x': plain"))).toBe('plain')
    expect(errMsg('just a string')).toBe('just a string')
  })

  it('newId returns short random ids', () => {
    const a = newId()
    expect(a).toMatch(/^[a-z0-9]{1,8}$/)
    expect(newId()).not.toBe(a)
  })
})

describe('metaStore [001/FR-018] [001/FR-030]', () => {
  const m1 = { objects: [{ objectId: 1, schema: 'dbo', name: 'T', type: 'U' as const }], columns: [] }

  it('caches metadata per profile and database and dedupes in-flight loads', async () => {
    clearMeta('p')
    bsSql.getMetadata.mockResolvedValue(m1)
    const [a, b] = await Promise.all([loadMeta('p', 'd'), loadMeta('p', 'd')])
    expect(a).toBe(m1)
    expect(b).toBe(m1)
    expect(await loadMeta('p', 'd')).toBe(m1)
    expect(bsSql.getMetadata).toHaveBeenCalledTimes(1)
    expect(getMeta('p', 'd')).toBe(m1)
  })

  it('reloads when forced and clears by profile', async () => {
    bsSql.getMetadata.mockResolvedValue(m1)
    await loadMeta('p2', 'd')
    await loadMeta('p2', 'd', true)
    expect(bsSql.getMetadata).toHaveBeenCalledTimes(2)
    await loadMeta('p3', 'd')
    clearMeta('p2')
    expect(getMeta('p2', 'd')).toBeUndefined()
    expect(getMeta('p3', 'd')).toBe(m1)
  })

  it('forgets failed loads so they can be retried', async () => {
    bsSql.getMetadata.mockRejectedValueOnce(new Error('denied')).mockResolvedValue(m1)
    await expect(loadMeta('p4', 'd')).rejects.toThrow('denied')
    await expect(loadMeta('p4', 'd')).resolves.toBe(m1)
  })

  it('notifies subscribers when metadata changes', async () => {
    const renders = vi.fn()
    function Probe() {
      renders(useMetaVersion())
      return <span>v</span>
    }
    const { unmount } = render(<Probe />)
    expect(screen.getByText('v')).toBeInTheDocument()
    const before = renders.mock.calls.length
    await act(async () => clearMeta('nobody'))
    expect(renders.mock.calls.length).toBe(before + 1)
    unmount()
  })
})
