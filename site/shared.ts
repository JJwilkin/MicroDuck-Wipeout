export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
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
