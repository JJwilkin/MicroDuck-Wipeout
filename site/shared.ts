export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
// Keep the manual controls available for existing driving bookmarks and testing.
const query = new URLSearchParams(location.search)
export const manualPlay = query.has('drive') || query.get('manual') === '1'
export async function copy(button: HTMLElement, value: string) {
  if (button.textContent === 'Copied') return
  const label = button.textContent
  try {
    await navigator.clipboard.writeText(value)
    button.textContent = 'Copied'
  } catch {
    window.prompt('Copy this text', value)
  }
  setTimeout(() => (button.textContent = label), 1700)
}
