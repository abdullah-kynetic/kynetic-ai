'use client';

import { Button } from '@/components/ui/button';
import type { Assignee } from '@/server/tasks';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { blankTask, TaskSheet } from './task-sheet';

/** The tasks page's one main action, in the page header. */
export function AddTask({
  assignees,
  timezone,
  currentUserId
}: {
  assignees: Assignee[];
  timezone: string;
  currentUserId: string;
}) {
  const [open, setOpen] = useState(0);
  return (
    <>
      <Button onClick={() => setOpen(Date.now())}>
        <IconPlus aria-hidden='true' /> Add task
      </Button>
      {open > 0 && (
        <TaskSheet
          key={open}
          open
          onOpenChange={(o) => !o && setOpen(0)}
          draft={blankTask(currentUserId)}
          assignees={assignees}
          timezone={timezone}
        />
      )}
    </>
  );
}
