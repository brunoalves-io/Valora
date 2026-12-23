// TypeScript · lib/readRows.ts · long lists read in full, however many requests it takes

type ReadError = { message: string; code?: string };
type Page<Row> = { data: Row[] | null; count: number | null; error: ReadError | null };

/** The server answers at most this many rows per request, whatever the app asks for. */
const PER_REQUEST = 1000;

/**
 * Reads rows until there are `upTo` of them or the list ends, and tells how many exist in all.
 * `request` must ask for `count: "exact"` and for an order without ties: that is what keeps a row
 * from being skipped or repeated between one request and the next.
 */
export async function readRows<Row>(
  request: (from: number, to: number) => PromiseLike<Page<Row>>,
  upTo = Infinity,
): Promise<{ data: Row[]; total: number; error: ReadError | null }> {
  const rows: Row[] = [];

  for (;;) {
    const last = Math.min(rows.length + PER_REQUEST, upTo) - 1;
    const { data, count, error } = await request(rows.length, last);
    // Entries deleted by someone else between two requests: the list simply ends sooner.
    if (error?.code === "PGRST103" && rows.length) return { data: rows, total: rows.length, error: null };
    if (error) return { data: rows, total: rows.length, error };

    for (const row of data ?? []) rows.push(row);
    const total = Math.max(count ?? 0, rows.length);
    if (!data?.length || rows.length >= Math.min(total, upTo)) {
      return { data: rows, total: data?.length ? total : rows.length, error: null };
    }
  }
}
