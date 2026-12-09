import Link from "next/link";

/**
 * "Page 2 of 5 (230 entries)" with Newer/Older links, under every log on the
 * Logs page. Hidden when everything fits on one page.
 */
export function LogPagination({
  page,
  total,
  pageSize,
  noun,
  hrefFor,
}: {
  page: number;
  total: number;
  pageSize: number;
  /** Plural, e.g. "entries", "runs". */
  noun: string;
  hrefFor: (page: number) => string;
}) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  if (lastPage <= 1) return null;

  return (
    <nav aria-label="Pages" className="flex items-center justify-between text-sm">
      <span className="text-muted-foreground">
        Page {page} of {lastPage} ({total} {noun})
      </span>
      <div className="flex gap-3">
        {page > 1 ? <Link href={hrefFor(page - 1)}>Newer</Link> : null}
        {page < lastPage ? <Link href={hrefFor(page + 1)}>Older</Link> : null}
      </div>
    </nav>
  );
}

/** The page number from ?page=, 1 when missing or invalid. */
export function toPage(value: string | undefined): number {
  return Math.max(1, Math.floor(Number(value)) || 1);
}
