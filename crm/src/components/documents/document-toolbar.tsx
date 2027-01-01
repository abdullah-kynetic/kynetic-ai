// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Form from 'next/form';
import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { DOCUMENTS_PATH, type DocumentsState } from '@/lib/documents-view';

/** Search by title. The folder and the view stay as they are. */
export function DocumentToolbar({ state }: { state: DocumentsState }) {
  return (
    <Form action={DOCUMENTS_PATH} role='search' className='flex gap-2 md:max-w-lg'>
      {state.kind ? <input type='hidden' name='kind' value={state.kind} /> : null}
      {state.view === 'list' ? <input type='hidden' name='view' value='list' /> : null}
      <InputGroup>
        <InputGroupInput
          key={state.q}
          type='search'
          name='q'
          defaultValue={state.q}
          maxLength={200}
          placeholder='Search documents'
          aria-label='Search documents'
        />
        <InputGroupAddon>
          <Icons.search aria-hidden='true' />
        </InputGroupAddon>
      </InputGroup>
      <Button type='submit' variant='outline' className='h-auto min-h-11'>
        Search
      </Button>
    </Form>
  );
}
