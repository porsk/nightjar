import { prepareInstance } from './server.ts'

export default async function globalSetup() {
  await prepareInstance()
}
