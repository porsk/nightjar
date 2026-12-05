/* global localStorage, document, fetch, window */
try {
  var theme = localStorage.getItem('nightjar.theme')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch {
  // no storage: the system theme applies
}

// Ask who is signed in right away: the app loads over the next moments and takes this answer instead of asking again.
try {
  window.__nightjarMe = fetch('/api/v1/me', { credentials: 'same-origin' }).catch(function () {
    return undefined
  })
} catch {
  // no fetch: the app asks for itself
}
