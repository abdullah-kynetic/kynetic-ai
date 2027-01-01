'use client';

import { useRouter } from 'next/navigation';
import * as React from 'react';

import { moveDealAction } from '@/app/dashboard/pipeline/actions';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { notify } from '@/lib/notify';
import type { BoardDeal, Stage as FullStage } from '@/server/deals/pipelines';
import { locate, moveCard, sameSpot, spotOf, type Columns, type Spot } from './board-state';

/** The screens only need these stage fields, so others can build a board from lighter data. */
export type Stage = Pick<FullStage, 'id' | 'name' | 'isWon' | 'isLost'>;

export type BoardData = {
  stages: Stage[];
  deals: Record<string, BoardDeal[]>;
  contactNames: Record<string, string>;
  overdueDealIds: string[];
  owners: { id: string; name: string }[];
  /** Optional per-deal content that replaces the amount row (the shop jobs board shows car details). */
  bodies?: Record<string, React.ReactNode>;
};

type Pending = { dealId: string; from: Spot; to: Spot; title: string; stageName: string };

/**
 * Moving deals, shared by the board and the table (F-16). The browser owns the optimistic order; the
 * server action persists each move, and a rejected move rolls just that card back with an error
 * toast. Moves are sent one at a time, in the order they were made. Undo sends the opposite move.
 */
export function useDealMoves(data: BoardData) {
  const router = useRouter();
  const [source, setSource] = React.useState(data);
  const [cols, setCols] = React.useState<Columns>(data.deals);
  // Fresh server data (filters changed, or a refresh after a failure) replaces the local order.
  if (source !== data) {
    setSource(data);
    setCols(data.deals);
  }
  const colsRef = React.useRef(cols);
  const apply = React.useCallback((next: Columns) => {
    colsRef.current = next;
    setCols(next);
  }, []);
  React.useEffect(() => {
    colsRef.current = cols;
  });

  const [announcement, setAnnouncement] = React.useState('');
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [reason, setReason] = React.useState('');
  const requestMoveRef = React.useRef<(id: string, to: Spot, isUndo?: boolean) => void>(null);
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const stageById = React.useMemo(() => new Map(data.stages.map((s) => [s.id, s])), [data.stages]);
  const dealById = React.useCallback(
    (id: string) =>
      Object.values(colsRef.current)
        .flat()
        .find((d) => d.id === id),
    []
  );

  /** Sends one move. `isUndo` swaps the Undo toast for a plain confirmation. */
  const persist = React.useCallback(
    (dealId: string, title: string, from: Spot, to: Spot, lostReason?: string, isUndo = false) => {
      const stageName = stageById.get(to.stageId)?.name ?? 'the new stage';
      queue.current = queue.current.then(async () => {
        const result = await moveDealAction(dealId, {
          stageId: to.stageId,
          afterDealId: to.afterDealId,
          ...(lostReason ? { lostReason } : {})
        });
        if (!result.ok) {
          // Roll back this card only; other moves may be in flight.
          apply(moveCard(colsRef.current, dealId, from.stageId, from.afterDealId));
          notify.error(`Could not move "${title}". ${result.message}`);
          setAnnouncement(`Could not move ${title}. It is back where it was.`);
          router.refresh();
          return;
        }
        // An Undo pressed after switching views has no board left to update, so reload the page's.
        if (!mounted.current) router.refresh();
        if (isUndo) {
          notify.success(`Move undone. "${title}" is back in ${stageById.get(to.stageId)?.name}.`);
          return;
        }
        notify.success(`Moved "${title}" to ${stageName}.`, {
          action: {
            label: 'Undo',
            onClick: () => requestMoveRef.current?.(dealId, from, true)
          }
        });
      });
    },
    [apply, router, stageById]
  );

  /** Commits a finished move: asks for a reason first when it lands in a Lost stage (F-14). */
  const commit = React.useCallback(
    (dealId: string, from: Spot, to: Spot, isUndo = false) => {
      const deal = dealById(dealId);
      if (!deal) return;
      const target = stageById.get(to.stageId);
      if (target?.isLost && from.stageId !== to.stageId) {
        setReason('');
        setPending({ dealId, from, to, title: deal.title, stageName: target.name });
        return;
      }
      setAnnouncement(announce(colsRef.current, dealId, deal.title, target?.name));
      persist(dealId, deal.title, from, to, undefined, isUndo);
    },
    [dealById, persist, stageById]
  );

  /** Moves a card to a spot (menu, undo): updates the screen now, then persists. */
  const requestMove = React.useCallback(
    (dealId: string, to: Spot | { stageId: string; afterDealId?: undefined }, isUndo = false) => {
      const before = colsRef.current;
      const from = spotOf(before, dealId);
      if (!from) return;
      const next = moveCard(before, dealId, to.stageId, to.afterDealId);
      const placed = spotOf(next, dealId);
      if (!placed || sameSpot(from, placed)) return;
      apply(next);
      commit(dealId, from, placed, isUndo);
    },
    [apply, commit]
  );
  React.useEffect(() => {
    requestMoveRef.current = requestMove;
  }, [requestMove]);

  const cancelLost = () => {
    if (!pending) return;
    // Put the card back: the move never reached the server.
    apply(
      moveCard(colsRef.current, pending.dealId, pending.from.stageId, pending.from.afterDealId)
    );
    setPending(null);
  };
  const confirmLost = () => {
    if (!pending || !reason.trim()) return;
    const p = pending;
    setPending(null);
    setAnnouncement(announce(colsRef.current, p.dealId, p.title, p.stageName));
    persist(p.dealId, p.title, p.from, p.to, reason.trim());
  };

  /** The live region and the lost reason dialog. Render once per screen. */
  const moveUi = (
    <>
      <div role='status' aria-live='polite' className='sr-only'>
        {announcement}
      </div>
      <Dialog open={pending !== null} onOpenChange={(open) => !open && cancelLost()}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>Why was this deal lost?</DialogTitle>
            <DialogDescription>
              {pending ? `"${pending.title}" is moving to ${pending.stageName}. ` : ''}
              A short reason is required so reports can show why jobs are lost.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label='Lost reason'
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder='For example: chose a cheaper quote'
          />
          <DialogFooter>
            <Button type='button' variant='outline' onClick={cancelLost}>
              Cancel
            </Button>
            <Button type='button' disabled={!reason.trim()} onClick={confirmLost}>
              Move to {pending?.stageName}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  return { cols, colsRef, apply, commit, requestMove, dealById, moveUi };
}

function announce(cols: Columns, dealId: string, title: string, stageName?: string) {
  const at = locate(cols, dealId);
  if (!at) return '';
  return `Moved ${title} to ${stageName ?? 'the new stage'}, position ${at.index + 1} of ${cols[at.stageId]!.length}`;
}
