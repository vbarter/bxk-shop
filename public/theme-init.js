// Applies saved theme and JS-boot guard before first paint without requiring inline script CSP exceptions.
try {
  const root = document.documentElement
  root.classList.add('xb-js-boot')
  setTimeout(function () {
    root.classList.remove('xb-js-boot')
  }, 4500)
  const saved = localStorage.getItem('xbuding-theme')
  const sysDark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
  const theme = saved === 'dark' || (saved === 'system' && sysDark) ? 'dark' : 'light'
  root.dataset.theme = theme
  root.style.colorScheme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0c0c0e' : '#f5f7fa')
} catch {}
