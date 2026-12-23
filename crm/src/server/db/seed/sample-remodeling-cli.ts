import { guardedSeed } from '../../demo/sample-remodeling-seed';

// bun run db:seed:sample-remodeling [--apply] [--variant after|before|both]
// bun run db:remove:sample-remodeling [--apply] [--variant after|before|both]
// Dry run unless --apply. Refuses anything that is not a local or staging database, and refuses to
// run unless PROVIDER_MODE=stub with every send flag off.
const args = process.argv.slice(2);
const remove = args.includes('--remove');
const at = args.indexOf('--variant');
const variant = at >= 0 ? (args[at + 1] as 'after' | 'before' | 'both') : 'both';
if (!['after', 'before', 'both'].includes(variant))
  throw new Error('--variant must be after, before or both');
const apply = args.includes('--apply');
const results = await guardedSeed(process.env, { apply, variant, remove });
for (const r of results)
  console.log(
    `${r.slug}: ${r.status}; rows=${r.rows}${r.status === 'planned' ? ` (dry run; pass --apply to ${remove ? 'delete' : 'write'})` : ''}`
  );
