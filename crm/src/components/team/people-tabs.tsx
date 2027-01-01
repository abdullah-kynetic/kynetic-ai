'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ReactNode } from 'react';

/** People first, the read only roles table second. */
export function PeopleTabs({
  label,
  people,
  roles
}: {
  label: string;
  people: ReactNode;
  roles: ReactNode;
}) {
  return (
    <Tabs defaultValue='people' className='gap-4'>
      <TabsList className='gap-1 group-data-horizontal/tabs:h-auto'>
        <TabsTrigger value='people' className='min-h-11 px-4'>
          {label}
        </TabsTrigger>
        <TabsTrigger value='roles' className='min-h-11 px-4'>
          Roles
        </TabsTrigger>
      </TabsList>
      <TabsContent value='people'>{people}</TabsContent>
      <TabsContent value='roles'>{roles}</TabsContent>
    </Tabs>
  );
}
