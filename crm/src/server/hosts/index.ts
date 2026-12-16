export {
  addHost,
  clearHostCache,
  hostAllowed,
  listHosts,
  markDnsVerified,
  removeHost,
  resolveHost,
  verifyRecord,
  type ResolvedHost,
  type TenantHost
} from './service';
export { RESERVED_HOSTS, isInternalAddress, isReservedHost, normalizeHostname } from './validation';
