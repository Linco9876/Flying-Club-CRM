export async function readXeroPages<T>(loadPage: (page: number) => Promise<T[]>, pageSize = 100, maxPages = 100): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = await loadPage(page);
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  throw new Error('Xero credit history is too large to read completely. No partial balances will be displayed.');
}
