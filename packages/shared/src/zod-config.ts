import { z } from 'zod'

// Zod's code generation calls Function(''), which the page's Content-Security-Policy blocks.
// Every module that builds schemas imports this file first, so the setting is in place before any schema exists.
z.config({ jitless: true })
