import { describe, expect, it } from 'vitest'
import { DEFAULT_NIGHT_HOURS, DEFAULT_TARGET_REPO, DEFAULT_WRITER_MODEL, loadConfig } from '../src/config.ts'

describe('config', () => {
  it('returns sensible defaults', () => {
    const cfg = loadConfig({})
    expect(cfg.targetRepo).toBe(DEFAULT_TARGET_REPO)
    expect(cfg.writerModel).toBe(DEFAULT_WRITER_MODEL)
    expect(cfg.nightHours).toBe(DEFAULT_NIGHT_HOURS)
    expect(cfg.fileTimeoutMs).toBe(15 * 60 * 1000)
    expect(cfg.verifyRuns).toBe(3)
  })

  it('supports env overrides', () => {
    const cfg = loadConfig({
      TARGET_REPO: 'D:\\custom\\repo',
      GAUNTLET_ROOT: 'D:\\custom\\gauntlet',
      WRITER_MODEL: 'gpt-4o',
      WRITER_PROVIDER_PROFILE: 'github-copilot',
      TIRION_BIN: 'C:\\bin\\tirion.exe',
      NIGHT_HOURS: '2.5',
      FILE_TIMEOUT_MS: '60000',
      VERIFY_RUNS: '5',
    })
    expect(cfg.targetRepo).toBe('D:\\custom\\repo')
    expect(cfg.writerModel).toBe('gpt-4o')
    expect(cfg.writerProviderProfile).toBe('github-copilot')
    expect(cfg.tirionBin).toBe('C:\\bin\\tirion.exe')
    expect(cfg.nightHours).toBe(2.5)
    expect(cfg.fileTimeoutMs).toBe(60000)
    expect(cfg.verifyRuns).toBe(5)
  })

  it('rejects non-positive numeric env values', () => {
    expect(() => loadConfig({ NIGHT_HOURS: '0' })).toThrow()
    expect(() => loadConfig({ FILE_TIMEOUT_MS: '-5' })).toThrow()
    expect(() => loadConfig({ VERIFY_RUNS: '1.5' })).toThrow()
  })
})
