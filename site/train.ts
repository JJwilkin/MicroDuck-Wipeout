import prompt from '../starter/PROMPT.md?raw'
import { $, copy } from './shared'
import { loadSeason } from './season'
import { bindEntry } from './arena'

$('prompt').textContent = prompt
const button = $<HTMLButtonElement>('copyPrompt')
button.disabled = false
button.onclick = () => copy(button, prompt)
const season = await loadSeason().catch(() => null)
$('timing').textContent =
  season && !season._note
    ? 'Paste its link below to race it now, or wait: within minutes, the evaluator picks up your model and races it on hidden courses. Check its progress in the standings.'
    : 'You can train and publish now. Once ranked races open, tagged ducks will enter automatically within minutes.'

bindEntry('duck.html')
