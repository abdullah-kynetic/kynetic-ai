/** The table's shape while its code loads. */
export function TablePlaceholder() {
  return (
    <div
      role='status'
      aria-label='Loading table'
      className='bg-muted h-96 animate-pulse rounded-lg motion-reduce:animate-none'
    />
  );
}
