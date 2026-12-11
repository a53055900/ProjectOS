import { describe, expect, it, vi } from 'vitest'
import { switchLocalWorkspace } from './useLocalWorkspaceSwitch'

describe('switchLocalWorkspace', () => {
  it('switches local selection without exporting or transferring data', () => {
    const reload = vi.fn()
    const write = vi.fn()
    expect(switchLocalWorkspace('local-team', 'legacy', 'workspace-key', write, reload)).toBe(true)
    expect(write).toHaveBeenCalledWith('workspace-key', 'local-team')
    expect(reload).toHaveBeenCalledOnce()
  })

  it('does not reload when the selected workspace is already active', () => {
    const reload = vi.fn()
    const write = vi.fn()
    expect(switchLocalWorkspace('legacy', 'legacy', 'workspace-key', write, reload)).toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})
