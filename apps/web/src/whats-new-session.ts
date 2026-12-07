let shown: string[] = []

/** The versions the sheet showed in this session, so Névjegy can mark them as new. */
export function rememberShownVersions(versions: string[]) {
  shown = versions
}

export const shownVersions = () => shown

export function forgetShownVersions() {
  shown = []
}
