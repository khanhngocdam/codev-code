export function isDefaultTitle(title: string) {
  return /^(New session - |Child session - )\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(title)
}

type SessionSummary = {
  title: string
  directory?: string
  parentID?: string
  time: { updated: number; archived?: number }
}

// Fork: the empty session that plain startup reuses — the newest parentless,
// unarchived, default-titled session in the current directory. Callers still
// confirm it has zero messages before adopting it.
export function selectEmptySession<T extends SessionSummary>(sessions: readonly T[], directory?: string) {
  return sessions
    .filter((x) => !x.parentID && !x.time.archived && isDefaultTitle(x.title))
    .filter((x) => !directory || x.directory === directory)
    .toSorted((a, b) => b.time.updated - a.time.updated)
    .at(0)
}

// Fork: the session `-c` lands on — the newest parentless conversation,
// skipping default-titled ones (the empty sessions auto-created at startup) so
// it resumes the last real conversation, falling back to the newest overall.
export function selectContinueSession<T extends SessionSummary>(sessions: readonly T[]) {
  const sorted = sessions.toSorted((a, b) => b.time.updated - a.time.updated).filter((x) => x.parentID === undefined)
  return sorted.find((x) => !isDefaultTitle(x.title)) ?? sorted.at(0)
}
