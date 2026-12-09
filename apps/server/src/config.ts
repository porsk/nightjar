import { z } from 'zod'

const configShape = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  NIGHTJAR_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9464),
  NIGHTJAR_WEB_DIR: z.string().min(1).optional(),
  NIGHTJAR_DATA_DIR: z.string().min(1).default('/data'),
  NIGHTJAR_TRANSCRIBER: z.enum(['sherpa', 'fake']).default('sherpa'),
  NIGHTJAR_SECRET_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters')
    .optional(),
  NIGHTJAR_TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  NIGHTJAR_DEMO: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  NIGHTJAR_DEMO_GUESTS_PER_DAY: z.coerce.number().int().min(1).default(100),
  NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY: z.coerce.number().int().min(0).default(60),
  NIGHTJAR_TURNSTILE_SITE_KEY: z.string().min(1).optional(),
  NIGHTJAR_TURNSTILE_SECRET: z.string().min(1).optional(),
})

const configSchema = configShape.superRefine((config, context) => {
  if (!config.NIGHTJAR_DEMO) return
  for (const name of ['NIGHTJAR_TURNSTILE_SITE_KEY', 'NIGHTJAR_TURNSTILE_SECRET'] as const) {
    if (config[name] === undefined) {
      context.addIssue({
        code: 'custom',
        path: [name],
        message: 'is required when NIGHTJAR_DEMO is true',
      })
    }
  }
})

export type Config = z.infer<typeof configSchema>

export class ConfigError extends Error {}

/** Validates the environment once at startup. Messages name the variables, never their values. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = configSchema.safeParse(env)
  if (result.success) return result.data
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
  throw new ConfigError(`Invalid configuration:\n  ${problems.join('\n  ')}`)
}
