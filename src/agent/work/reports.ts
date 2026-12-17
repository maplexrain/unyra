/**
 * Pure system-generated work messages. Keeping wording and branching here makes the
 * manager's close-out flow readable and lets tests pin report semantics without a manager.
 */
export type AbnormalWorkKind = 'error' | 'interrupted' | 'incomplete' | 'unavailable'

/** System report text for an abnormal work termination (delivered back to role). */
export function abnormalReportText(workName: string, issue: string, kind: AbnormalWorkKind): string {
  const label =
    kind === 'error'
      ? 'failed with an error'
      : kind === 'interrupted'
        ? 'was interrupted'
        : kind === 'incomplete'
          ? 'ended abnormally (incomplete output)'
          : 'could not start'
  return [
    `[Work terminated abnormally] Work "${workName}" ${label} this round.`,
    kind === 'incomplete' ? 'The delivered part may be incomplete; verify before relying on it.' : 'No normal delivery this round.',
    `Cause: ${issue}`,
    'Context and completed progress are preserved. Decide accordingly: continue with the same work, switch to another work, or explain the current state to the user first.',
  ].join('\n')
}

/** System report sent to role when a work is stopped with a user-written statement. */
export function stopWithStatementReportText(workName: string, statement: string, hadRunningLoop: boolean): string {
  return [
    '[User stopped work]',
    'Work "' + workName + '"' + (hadRunningLoop ? "'s current loop has been closed." : ' has been stopped (no loop was running).'),
    'Stop statement: ' + statement,
    'Existing context is preserved; decide next steps from this statement and give the user a brief closing note if needed.',
  ].join('\n')
}