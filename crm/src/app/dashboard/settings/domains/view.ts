import { dnsRecordsFor, type TenantHost } from '@/server/hosts';
import type { HostStatus, HostView } from './copy';

/** The plain data the Domains screen needs for one host, records included. */
export function toView(h: TenantHost): HostView {
  return {
    id: h.id,
    hostname: h.hostname,
    status: h.status as HostStatus,
    lastErrorCode: h.lastErrorCode,
    isCanonical: h.isCanonical,
    redirectToCanonical: h.redirectToCanonical,
    records: dnsRecordsFor(h)
  };
}
