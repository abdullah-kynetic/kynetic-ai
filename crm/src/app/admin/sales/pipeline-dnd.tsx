// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  boardCardClass,
  boardColumnClass,
  ColumnHeader
} from '@/features/pipeline/board/board-parts';
import { COLUMN_PAGE } from '@/features/pipeline/board/board-state';
import { MoveMenu } from '@/features/pipeline/board/move-menu';
import { cn } from '@/lib/utils';
import * as React from 'react';
import {
  moveTargets,
  usePipelineMove,
  type CardData,
  type PipelineColumnId
} from './pipeline-move';

const MoveContext = React.createContext<ReturnType<typeof usePipelineMove>['move'] | null>(null);

export function MoveError({ message }: { message: string | null }) {
  return message ? (
    <div
      role='alert'
      className='border-destructive/40 bg-destructive/10 text-destructive rounded-lg border p-3 text-sm'
    >
      Not saved. {message}
    </div>
  ) : null;
}

/** Wraps the pipeline columns. A drop is saved on the server, then the page is refreshed from it. */
export function PipelineDnd({
  children,
  canMove
}: {
  children: React.ReactNode;
  canMove: boolean;
}) {
  const { move, error } = usePipelineMove();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function onDragEnd(event: DragEndEvent) {
    const card = event.active.data.current as CardData | undefined;
    const to = event.over ? (String(event.over.id) as PipelineColumnId) : null;
    if (card && to) void move(card, to);
  }

  return (
    <div className='min-w-0 space-y-3'>
      <MoveError message={error} />
      <p className='text-muted-foreground text-sm'>
        {canMove
          ? 'Drag a card to another stage, or use its menu. Each move is saved. A deal moved to Building opens the client account form first.'
          : 'Only a Kynetic admin can move cards.'}
      </p>
      <MoveContext.Provider value={move}>
        <DndContext
          id='sales-pipeline'
          sensors={sensors}
          onDragEnd={onDragEnd}
          accessibility={{
            screenReaderInstructions: {
              draggable:
                'Drag with a pointer. With a keyboard, use the Move to stage menu next to it.'
            }
          }}
        >
          {children}
        </DndContext>
      </MoveContext.Provider>
    </div>
  );
}

export function PipelineColumn({
  column,
  label,
  count,
  children
}: {
  column: PipelineColumnId;
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <section
      ref={setNodeRef}
      aria-label={`${label} stage`}
      className={cn(
        boardColumnClass,
        'flex min-h-48 min-w-[82%] shrink-0 snap-start flex-col md:min-w-0 md:shrink',
        isOver && 'ring-primary ring-2'
      )}
    >
      <ColumnHeader name={label} count={count} tone={column === 'live' ? 'success' : 'info'} />
      {children}
    </section>
  );
}

/** Shows a column's first cards, with "Show more" for the rest (never every card at once). */
export function ColumnWindow({ label, children }: { label: string; children: React.ReactNode }) {
  const cards = React.Children.toArray(children);
  const [limit, setLimit] = React.useState(COLUMN_PAGE);
  const hidden = cards.length - limit;
  return (
    <>
      {cards.slice(0, limit)}
      {hidden > 0 && (
        <Button type='button' variant='outline' onClick={() => setLimit((n) => n + COLUMN_PAGE)}>
          Show {Math.min(hidden, COLUMN_PAGE)} more of {hidden}
          <span className='sr-only'> in {label}</span>
        </Button>
      )}
    </>
  );
}

/** A draggable card. Only the grip is the drag handle, so buttons and inputs inside keep working. */
export function PipelineCard({
  data,
  name,
  detail,
  href,
  canMove,
  children
}: {
  data: CardData;
  name: string;
  detail?: string | null;
  /** Opens the card's record; cards without one show the name as text. */
  href?: React.ReactNode;
  canMove: boolean;
  children?: React.ReactNode;
}) {
  const move = React.useContext(MoveContext);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `${data.kind}:${data.id}`,
    data,
    disabled: !canMove
  });
  return (
    <article
      ref={setNodeRef}
      aria-label={name}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(boardCardClass, 'text-sm', isDragging && 'relative z-10 opacity-70 shadow-md')}
    >
      <div className='flex items-start justify-between gap-1'>
        <div className='min-w-0'>
          {href ?? <h3 className='line-clamp-2 font-medium break-words'>{name}</h3>}
          {detail && <p className='text-muted-foreground truncate'>{detail}</p>}
        </div>
        {canMove && move && (
          <div className='-mt-1 -mr-1 flex shrink-0 items-center'>
            <button
              type='button'
              aria-label={`Drag ${name} to another stage`}
              className='text-muted-foreground hover:bg-secondary focus-visible:ring-ring flex size-8 cursor-grab touch-none items-center justify-center rounded-md focus-visible:ring-2 pointer-coarse:size-11'
              {...attributes}
              {...listeners}
            >
              <Icons.gripVertical aria-hidden className='size-4' />
            </button>
            <MoveMenu
              label={`Move ${name} to stage`}
              targets={moveTargets(data)}
              onMove={(to) => void move(data, to as PipelineColumnId)}
            />
          </div>
        )}
      </div>
      {children}
    </article>
  );
}
