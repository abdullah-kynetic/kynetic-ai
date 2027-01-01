'use client';

import { useRouter } from 'next/navigation';
import * as React from 'react';
import { movePipelineCardAction } from './actions';

export type PipelineColumnId = 'audit_pending' | 'proposal' | 'building' | 'testing' | 'live';
export type CardData = {
  kind: 'deal' | 'client';
  id: string;
  column: PipelineColumnId;
  createHref?: string;
};

const TARGETS: Record<CardData['kind'], { id: PipelineColumnId; name: string }[]> = {
  deal: [
    { id: 'audit_pending', name: 'Audit pending' },
    { id: 'proposal', name: 'Proposal' },
    { id: 'building', name: 'Building (create the account first)' }
  ],
  client: [
    { id: 'proposal', name: 'Proposal' },
    { id: 'building', name: 'Building' },
    { id: 'testing', name: 'Testing' },
    { id: 'live', name: 'Live' }
  ]
};

/** The columns this card can be moved to from its "Move to stage" menu. */
export const moveTargets = (card: CardData) =>
  TARGETS[card.kind].filter((t) => t.id !== card.column);

/** One way to move a card, whether by drag or menu. It saves on the server and reloads from it. */
export function usePipelineMove() {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);

  const move = React.useCallback(
    async (card: CardData, to: PipelineColumnId) => {
      if (to === card.column) return;
      setError(null);
      const needsAccount = card.kind === 'deal' && ['building', 'testing', 'live'].includes(to);
      if (needsAccount && card.createHref) {
        router.push(card.createHref);
        return;
      }
      try {
        const result = await movePipelineCardAction(card.kind, card.id, to);
        if (!result.ok) setError(result.message);
      } catch {
        setError('Check your connection and try again.');
      }
      router.refresh();
    },
    [router]
  );

  return { move, error };
}
