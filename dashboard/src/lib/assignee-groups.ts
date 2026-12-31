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
