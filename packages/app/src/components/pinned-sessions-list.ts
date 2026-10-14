// How many pinned rows the sidebar shows before the section scrolls. Pinned is
// content-sized rather than flexible, so without a cap a long pin list would
// push Recents out of the column; past this it scrolls inside itself instead.
export const PINNED_VISIBLE_ROWS = 5

// Pinned rows follow pin order, newest pin first — deliberately not the
// recency order Recents uses. A pinned row that reshuffled every time its
// session was touched would defeat the point of pinning it.
//
// Ids outlive the sessions they name: a session can be deleted on another
// device, archived, or belong to a project that is no longer open, and its id
// sits in storage regardless. Resolving through the records list drops those
// silently, which is also what keeps the stored list self-healing.
// Generic over the record rather than tied to HomeSessionRecord: the id is all
// it reads, and staying structural keeps this module free of a dependency back
// on pages/home-model.
export function orderPinnedRecords<T extends { session: { id: string } }>(records: T[], ids: string[]) {
  const byID = new Map(records.map((record) => [record.session.id, record] as const))
  return ids.flatMap((id) => {
    const record = byID.get(id)
    return record ? [record] : []
  })
}

export function togglePinnedIDs(ids: string[], id: string) {
  if (ids.includes(id)) return ids.filter((item) => item !== id)
  return [id, ...ids]
}
