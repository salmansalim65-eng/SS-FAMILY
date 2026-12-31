/** Group by actual assignee identity. A shared task appears under each assignee. */
export function groupTasksByAssignee<T>(
  tasks: T[],
  getIds: (task: T) => string[],
  selected = "",
): { id: string | null; tasks: T[] }[] {
  const groups = new Map<string | null, T[]>();
  for (const task of tasks) {
    const ids = [...new Set(getIds(task).filter(Boolean))];
    const keys: (string | null)[] = selected
      ? (ids.includes(selected) ? [selected] : [])
      : (ids.length ? ids : [null]);
    for (const key of keys) {
      const items = groups.get(key);
      if (items) items.push(task);
      else groups.set(key, [task]);
    }
  }
  return [...groups].map(([id, items]) => ({ id, tasks: items }));
}

/** UI-only ordering; never mutate stored bucket positions or choose a different default. */
export function saraBucketsFirst<T extends { id: string; name: string }>(buckets: T[], linkedIds: ReadonlySet<string> = new Set()): T[] {
  const isReserved = (b: T) => b.name.trim() === "Sara (AI)";
  const hasLinked = buckets.some((b) => isReserved(b) && linkedIds.has(b.id));
  const first = (b: T) => isReserved(b) && (!hasLinked || linkedIds.has(b.id));
  return [...buckets.filter(first), ...buckets.filter((b) => !first(b))];
}
