type QueryResult<T> = { data: T[] | null; error: unknown };
type LoadResult<T> = { data: T[] | null; error: { message: string } | null };
const queryError = (error: unknown): { message: string } =>
  error && typeof error === 'object' && 'message' in error
    ? error as { message: string }
    : { message: String(error) };

export async function loadBatchedQuery<T>(
  ids: string[],
  fetchPage: (ids: string[], from: number, to: number) => PromiseLike<QueryResult<T>>,
): Promise<LoadResult<T>> {
  try { return { data: await loadRelatedRecordRows(ids, fetchPage), error: null }; }
  catch (error) { return { data: null, error: queryError(error) }; }
}

export async function loadPagedQuery<T>(
  fetchPage: (from: number, to: number) => PromiseLike<QueryResult<T>>,
): Promise<LoadResult<T>> {
  try { return { data: await loadRecordPages(fetchPage), error: null }; }
  catch (error) { return { data: null, error: queryError(error) }; }
}

export async function loadRecordPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<QueryResult<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

export async function loadRelatedRecordRows<T>(
  ids: string[],
  fetchPage: (ids: string[], from: number, to: number) => PromiseLike<QueryResult<T>>,
): Promise<T[]> {
  const uniqueIds = [...new Set(ids)];
  const rows: T[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    const batch = uniqueIds.slice(offset, offset + 100);
    rows.push(...await loadRecordPages((from, to) => fetchPage(batch, from, to)));
  }
  return rows;
}
