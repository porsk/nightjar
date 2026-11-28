/* global localStorage, document */
try {
  var theme = localStorage.getItem('nightjar.theme')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch {
  // no storage: the system theme applies
}
