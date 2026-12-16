import { handleExport } from '@/features/data-viewer/export-route';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => handleExport(req, 'client');
