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
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { moveClientStageAction } from './actions';

export type ClientStageId =
  | 'proposal'
  | 'building'
  | 'testing'
  | 'live'
  | 'at_risk'
  | 'churned'
  | 'demo'
  | 'archived';
export type ClientCard = {
  id: string;
  name: string;
  plan: string;
  health: string;
  stage: ClientStageId;
  locked: boolean;
};

export const CLIENT_STAGES: { id: ClientStageId; name: string }[] = [
  { id: 'building', name: 'Building' },
  { id: 'testing', name: 'Testing' },
  { id: 'live', name: 'Live' },
  { id: 'at_risk', name: 'At risk' },
  { id: 'churned', name: 'Churned' },
  { id: 'demo', name: 'Demo' }
];

/** Tag colours per stage: a tinted pair, never a solid block (docs/design/DESIGN-SYSTEM.md). */
const STAGE_TAG: Record<ClientStageId, string> = {
  proposal: 'bg-[var(--ds-tag-gray-bg)] text-[var(--ds-tag-gray-text)]',
  building: 'bg-[var(--ds-tag-blue-bg)] text-[var(--ds-tag-blue-text)]',
  testing: 'bg-[var(--ds-tag-orange-bg)] text-[var(--ds-tag-orange-text)]',
  live: 'bg-[var(--ds-tag-green-bg)] text-[var(--ds-tag-green-text)]',
  at_risk: 'bg-[var(--ds-tag-red-bg)] text-[var(--ds-tag-red-text)]',
  churned: 'bg-[var(--ds-tag-gray-bg)] text-[var(--ds-tag-gray-text)]',
  demo: 'bg-[var(--ds-tag-purple-bg)] text-[var(--ds-tag-purple-text)]',
  archived: 'bg-[var(--ds-tag-gray-bg)] text-[var(--ds-tag-gray-text)]'
};

function Card({ card, canMove }: { card: ClientCard; canMove: boolean }) {
  const disabled = !canMove || card.locked;
  const router = useRouter();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.id,
    disabled
  });
  // A drag ends with a click on the same button; ignore that one so a move never opens the client.
  const justDragged = useRef(false);
  useEffect(() => {
    if (isDragging) {
      justDragged.current = true;
      return;
    }
    const t = setTimeout(() => {
      justDragged.current = false;
    }, 0);
    return () => clearTimeout(t);
  }, [isDragging]);
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={`bg-card hover:bg-muted/50 rounded-lg border p-2 text-[13px] leading-snug ${isDragging ? 'z-10 opacity-70 shadow-[var(--ds-shadow-strong)]' : ''}`}
    >
      <button
        type='button'
        className={`w-full touch-none text-left focus-visible:ring-2 focus-visible:ring-ring ${disabled ? '' : 'cursor-grab'}`}
        {...attributes}
        {...listeners}
        onClick={() => {
          if (!justDragged.current) router.push(`/admin/clients/${card.id}`);
        }}
      >
        <span className='block px-1 font-medium'>{card.name}</span>
        <span className='text-muted-foreground mt-1 block px-1 text-xs'>
          {card.plan} · Health {card.health}
        </span>
        <span className='sr-only'>
          {disabled
            ? 'Locked, cannot change stage. Press Enter to open the client.'
            : 'Drag to change client stage. Press Enter to open the client.'}
        </span>
      </button>
    </div>
  );
}

function Column({
  stage,
  cards,
  canMove
}: {
  stage: { id: ClientStageId; name: string };
  cards: ClientCard[];
  canMove: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  return (
    <section
      ref={setNodeRef}
      aria-label={`${stage.name} stage`}
      className={`min-h-48 w-[200px] shrink-0 space-y-1 border-l p-2 first:border-l-0 ${isOver ? 'bg-[var(--ds-accent-tint)]' : ''}`}
    >
      <div className='flex items-center justify-between gap-2 px-1 pb-1'>
        <h2
          className={`inline-flex h-5 items-center gap-1.5 rounded px-2 text-xs font-medium ${STAGE_TAG[stage.id]}`}
        >
          <span aria-hidden='true' className='size-1.5 rounded-full bg-current' />
          {stage.name}
        </h2>
        <span className='text-muted-foreground text-xs tabular-nums'>{cards.length}</span>
      </div>
      {cards.map((card) => (
        <Card key={card.id} card={card} canMove={canMove} />
      ))}
      {cards.length === 0 && <p className='text-muted-foreground px-1 text-xs'>No clients here.</p>}
    </section>
  );
}

export function ClientsBoard({
  initialCards,
  canMove
}: {
  initialCards: ClientCard[];
  canMove: boolean;
}) {
  const [cards, setCards] = useState(initialCards);
  const [error, setError] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  async function onDragEnd(event: DragEndEvent) {
    const id = String(event.active.id);
    const stage = event.over ? (String(event.over.id) as ClientStageId) : null;
    const current = cards.find((card) => card.id === id);
    if (!current || !stage || stage === current.stage || current.locked) return;
    setError(null);
    setCards((all) => all.map((card) => (card.id === id ? { ...card, stage } : card)));
    try {
      const result = await moveClientStageAction(id, stage);
      if (result.ok) return;
      setError(result.message);
    } catch {
      setError('Check your connection and try again.');
    }
    setCards((all) =>
      all.map((card) => (card.id === id ? { ...card, stage: current.stage } : card))
    );
  }

  return (
    <div className='min-w-0 space-y-2'>
      {error && (
        <div
          role='alert'
          className='border-destructive/40 bg-destructive/10 text-destructive rounded-lg border p-4 text-sm'
        >
          Client stage was not saved. {error}
        </div>
      )}
      <p className='text-muted-foreground text-sm ds:text-[13px]'>
        {canMove
          ? 'Drag a client to another stage. Each move is saved and recorded in the audit log.'
          : 'Only a Kynetic admin can move clients between stages.'}
      </p>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className='relative flex overflow-x-auto pb-4' aria-label='Client lifecycle board'>
          {CLIENT_STAGES.map((stage) => (
            <Column
              key={stage.id}
              stage={stage}
              canMove={canMove}
              cards={cards.filter((card) => card.stage === stage.id)}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
