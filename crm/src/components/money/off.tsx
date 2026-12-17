import { NoAccess } from '@/components/ui/states';

export function ModuleOff({ what }: { what: 'Quotes' | 'Invoices' }) {
  return (
    <NoAccess
      title={`${what} are not switched on.`}
      description='Ask your Kynetic contact to switch this on for your business.'
    />
  );
}
