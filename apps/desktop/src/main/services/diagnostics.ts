/**
 * The text "Copy diagnostics" puts on the clipboard for a bug report:
 * versions (Trellis, Electron, the OS, git) and the end of the log file.
 *
 * It contains what the log contains (repository folder paths, git's error
 * messages) and nothing else: no settings, keys or file contents. The user
 * sees it before sending it anywhere, as it goes on their clipboard.
 */
export interface DiagnosticsInput {
  appVersion: string
  versions: { electron?: string; chrome?: string; node?: string }
  os: { platform: string; release: string; arch: string }
  /** e.g. "2.45.1", or a note such as "not installed". */
  git: string
  openRepos: number
  /** The end of the log file. */
  log: string
}

export function buildDiagnostics(input: DiagnosticsInput): string {
  const { versions, os } = input
  return [
    `Trellis ${input.appVersion}`,
    `Electron ${versions.electron ?? '?'} (Chrome ${versions.chrome ?? '?'}, Node ${versions.node ?? '?'})`,
    `OS: ${os.platform} ${os.release} ${os.arch}`,
    `Git: ${input.git}`,
    `Open repositories: ${input.openRepos}`,
    '',
    '--- Recent log ---',
    input.log.trim() || '(empty)',
  ].join('\n')
}
