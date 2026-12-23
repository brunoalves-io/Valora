// TypeScript · lib/readRows.ts · long lists read in full, however many requests it takes

type ReadError = { message: string; code?: string };
type Page<Row> = { data: Row[] | null; count: number | null; error: ReadError | null };

/** The server answers at most this many rows per request, whatever the app asks for. */
const PER_REQUEST = 1000;
/** Requests under way together, once the first one has told how long the list is. */
const TOGETHER = 4;
/** Times a list that changes while it is being read is started over before it is taken as it came. */
const ATTEMPTS = 3;

/**
 * Reads the first `upTo` rows of a list, or all of it, and tells how many exist.
 * With an error there are no rows: a part of the list never passes for the whole of it.
 * `request` must ask for `count: "exact"` and for an order without ties: that is what keeps a row
 * from being skipped or repeated between one request and the next.
 */
export async function readRows<Row>(
  request: (from: number, to: number) => PromiseLike<Page<Row>>,
  upTo = Infinity,
): Promise<{ data: Row[]; total: number; error: ReadError | null }> {
  for (let attempt = 1; ; attempt += 1) {
    const first = await request(0, Math.min(PER_REQUEST, upTo) - 1);
    if (first.error) return { data: [], total: 0, error: first.error };

    const rows = [...(first.data ?? [])];
    const total = Math.max(first.count ?? 0, rows.length);
    const wanted = Math.min(total, upTo);
    // What came is what the server gives at a time, even if it is set to give less.
    const size = rows.length;
    let steady = true;

    for (let next = size; size && next < wanted; next += size * TOGETHER) {
      const starts = Array.from({ length: TOGETHER }, (_, i) => next + i * size).filter((from) => from < wanted);
      const pages = await Promise.all(starts.map((from) => request(from, Math.min(from + size, wanted) - 1)));

      for (const { data, count, error } of pages) {
        // PGRST103: the list got shorter meanwhile and this part of it is gone.
        if (error && error.code !== "PGRST103") return { data: [], total: 0, error };
        // Someone added or removed a row: what was read before and after it does not fit together.
        if (count !== total) steady = false;
        for (const row of data ?? []) rows.push(row);
      }
    }

    if (steady || attempt === ATTEMPTS) {
      return { data: rows, total: rows.length < wanted ? rows.length : total, error: null };
    }
  }
}
