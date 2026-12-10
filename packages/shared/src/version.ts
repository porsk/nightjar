export const appVersion = '0.10.0' // x-release-please-version

export const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/

const parts = (version: string) => version.split('.').map(Number)

/** Compares `x.y.z` numerically, so 0.10.0 is newer than 0.9.0. Negative, zero or positive like a sort callback. */
export function compareVersions(a: string, b: string): number {
  const left = parts(a)
  const right = parts(b)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}
