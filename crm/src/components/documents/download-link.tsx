import { Icons } from '@/components/icons';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The one download action: the signed link route, named after the file for screen readers. */
export function DownloadLink({
  id,
  title,
  className,
  labelClassName
}: {
  id: string;
  title: string;
  className?: string;
  labelClassName?: string;
}) {
  return (
    <a
      className={cn(buttonVariants({ variant: 'outline' }), 'min-w-11', className)}
      href={`/api/documents/${id}/download`}
      aria-label={`Download ${title}`}
    >
      <Icons.download aria-hidden='true' />
      <span className={labelClassName}>Download</span>
    </a>
  );
}
