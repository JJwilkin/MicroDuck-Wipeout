import prompt from '../starter/PROMPT.md?raw'
import { $, copy } from './shared'
import { loadSeason } from './season'
import { enterDuck } from './arena'

$('prompt').textContent = prompt
const button = $<HTMLButtonElement>('copyPrompt')
button.disabled = false
button.onclick = () => copy(button, prompt)
const season = await loadSeason().catch(() => null)
$('timing').textContent =
  season && !season._note
    ? 'Paste its link below to race it now, or wait: within minutes, the evaluator picks up your model and races it on hidden courses. Check its progress in the standings.'
    : 'You can train and publish now. Once ranked races open, tagged ducks will enter automatically within minutes.'

const form = $<HTMLFormElement>('enter')
form.onsubmit = async (e) => {
  e.preventDefault()
  const repo = $<HTMLInputElement>('duckRepo').value.trim()
  const submit = form.querySelector('button')!
  submit.disabled = true
  $('enterStatus').textContent = 'Checking ' + repo + ' on Hugging Face…'
  try {
    const id = await enterDuck(repo)
    location.href = 'duck.html?id=' + encodeURIComponent(id) + location.search.replace(/^\?/, '&')
  } catch (err) {
    $('enterStatus').textContent = (err as Error).message
    submit.disabled = false
  }
}
