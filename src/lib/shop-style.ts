export function shopAccent(theme?: string): string {
  if (theme === 'ocean' || theme === 'blue') return '#1d4ed8'
  if (theme === 'terracotta' || theme === 'violet') return '#c2593f'
  return '#16654e'
}
