export function mergeLessonRows(bundledRows, databaseRows = []) {
  const rowsById = new Map(bundledRows.map((row) => [row.id, row]));
  for (const row of databaseRows) {
    const merged = { ...rowsById.get(row.id) };
    for (const [key, value] of Object.entries(row)) {
      if (value !== undefined) merged[key] = value;
    }
    rowsById.set(row.id, merged);
  }
  return [...rowsById.values()].sort((left, right) => left.order_num - right.order_num);
}
