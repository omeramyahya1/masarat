// Development only: puts the government's and the platform's accounts back to exactly the trial
// ones the login page lists (ministry.demo, ministry.supervisor, ministry.agent, masarat.admin,
// masarat.dev), with their roles, names, phones and passwords, enabled:
//   bun run --filter @masarat/api accounts:restore-trial
// Every other government or platform account is removed. What they did (reports, decisions, tax
// and fee changes) moves to the trial account of the same rank, so no history is lost.
// Company accounts aren't touched. Refused with APP_ENV=production or without DEMO_MODE=true.
import { cancel, confirm, intro, isCancel, outro } from '@clack/prompts'
import { config } from '../config'
import { closeDb } from '../db'
import { listManagedAccounts, restoreTrialAccounts } from './accounts'

if (import.meta.main) {
  if (config.production || !config.demoMode) {
    console.error('Only in development with DEMO_MODE=true: it removes accounts')
    process.exit(1)
  }
  const others = (await listManagedAccounts()).filter((a) => !a.trial)
  if (process.stdin.isTTY && !process.argv.includes('--yes')) {
    intro('Masarat: restore the trial accounts')
    const sure = await confirm({
      message:
        others.length > 0
          ? `Remove ${others.map((a) => a.username).join(', ')} and restore the trial accounts?`
          : 'Restore the trial accounts?'
    })
    if (isCancel(sure) || !sure) {
      cancel('Nothing changed')
      await closeDb()
      process.exit(1)
    }
  }
  const summary = await restoreTrialAccounts()
  const lines = [
    summary.restored.length ? `Restored: ${summary.restored.join(', ')}` : null,
    summary.created.length ? `Created: ${summary.created.join(', ')}` : null,
    summary.removed.length ? `Removed: ${summary.removed.join(', ')}` : 'Removed: none'
  ].filter((line): line is string => line !== null)
  if (process.stdin.isTTY) outro(lines.join('\n'))
  else console.log(lines.join('\n'))
  await closeDb()
}
