import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from './config.ts'

const valid = { DATABASE_URL: 'postgres://nightjar:s3cret-pw@db:5432/nightjar' }

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig(valid)).toMatchObject({
      PORT: 3000,
      NIGHTJAR_METRICS_PORT: 9464,
      LOG_LEVEL: 'info',
      NIGHTJAR_TRUST_PROXY: 0,
    })
  })

  it('reads NIGHTJAR_TRUST_PROXY as a number of proxies', () => {
    expect(loadConfig({ ...valid, NIGHTJAR_TRUST_PROXY: '1' }).NIGHTJAR_TRUST_PROXY).toBe(1)
  })

  it('reads overrides', () => {
    const config = loadConfig({
      ...valid,
      PORT: '8080',
      NIGHTJAR_METRICS_PORT: '9000',
      LOG_LEVEL: 'warn',
    })
    expect(config).toMatchObject({ PORT: 8080, NIGHTJAR_METRICS_PORT: 9000, LOG_LEVEL: 'warn' })
  })

  it('names every bad variable and never prints a secret value', () => {
    const run = () => loadConfig({ DATABASE_URL: 's3cret-pw', LOG_LEVEL: 'loud' })
    expect(run).toThrow(ConfigError)
    try {
      run()
    } catch (error) {
      const message = (error as Error).message
      expect(message).toContain('DATABASE_URL')
      expect(message).toContain('LOG_LEVEL')
      expect(message).not.toContain('s3cret-pw')
    }
  })

  it('fails when DATABASE_URL is missing', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/)
  })
})

describe('010-cloud-transcription: NIGHTJAR_SECRET_KEY in the configuration', () => {
  it('AC-12: accepts 64 hex characters, and rejects any other value without echoing it', () => {
    const good = 'ab12'.repeat(16)
    expect(loadConfig({ ...valid, NIGHTJAR_SECRET_KEY: good }).NIGHTJAR_SECRET_KEY).toBe(good)
    expect(loadConfig(valid).NIGHTJAR_SECRET_KEY).toBeUndefined()
    for (const bad of ['', 'short', 'zz12'.repeat(16), `${good}0`]) {
      const error = (() => {
        try {
          loadConfig({ ...valid, NIGHTJAR_SECRET_KEY: bad })
        } catch (caught) {
          return caught
        }
        return undefined
      })()
      expect(error).toBeInstanceOf(ConfigError)
      const message = (error as ConfigError).message
      expect(message).toContain('NIGHTJAR_SECRET_KEY')
      if (bad !== '') expect(message).not.toContain(bad)
    }
  })
})

describe('030-demo: demo settings in the configuration', () => {
  const demoKeys = { NIGHTJAR_TURNSTILE_SITE_KEY: 'site-key', NIGHTJAR_TURNSTILE_SECRET: 'sec-123' }

  it('AC-1: demo is off by default and needs no Turnstile keys', () => {
    expect(loadConfig(valid)).toMatchObject({
      NIGHTJAR_DEMO: false,
      NIGHTJAR_DEMO_GUESTS_PER_DAY: 100,
      NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY: 60,
    })
  })

  it('AC-2: demo on without the secret fails and names the variable, not a value', () => {
    const run = () =>
      loadConfig({ ...valid, NIGHTJAR_DEMO: 'true', NIGHTJAR_TURNSTILE_SITE_KEY: 'site-key' })
    expect(run).toThrow(ConfigError)
    expect(run).toThrow(/NIGHTJAR_TURNSTILE_SECRET/)
    expect(run).not.toThrow(/site-key/)
  })

  it('AC-2: demo on without the site key fails and names the variable', () => {
    expect(() =>
      loadConfig({ ...valid, NIGHTJAR_DEMO: 'true', NIGHTJAR_TURNSTILE_SECRET: 'sec-123' }),
    ).toThrow(/NIGHTJAR_TURNSTILE_SITE_KEY/)
  })

  it('AC-2: demo on with both keys reads the caps', () => {
    const config = loadConfig({
      ...valid,
      ...demoKeys,
      NIGHTJAR_DEMO: 'true',
      NIGHTJAR_DEMO_GUESTS_PER_DAY: '5',
      NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY: '12',
    })
    expect(config).toMatchObject({
      NIGHTJAR_DEMO: true,
      NIGHTJAR_DEMO_GUESTS_PER_DAY: 5,
      NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY: 12,
    })
  })

  it('rejects a value that is not true or false', () => {
    expect(() => loadConfig({ ...valid, NIGHTJAR_DEMO: 'yes' })).toThrow(/NIGHTJAR_DEMO/)
  })
})
