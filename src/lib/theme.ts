import { ref } from 'vue'

export type ColorTheme = 'light' | 'dark'

function initialTheme(): ColorTheme {
  try {
    const saved = localStorage.getItem('xbuding-theme')
    if (saved === 'dark' || saved === 'light') return saved
  } catch {}
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export const colorTheme = ref<ColorTheme>(initialTheme())

export function setColorTheme(next: ColorTheme) {
  colorTheme.value = next
  try {
    localStorage.setItem('xbuding-theme', next)
  } catch {}
  document.documentElement.dataset.theme = next
  document.documentElement.style.colorScheme = next
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#0c0c0e' : '#f7f8fa')
}

export function toggleColorTheme() {
  setColorTheme(colorTheme.value === 'dark' ? 'light' : 'dark')
}
