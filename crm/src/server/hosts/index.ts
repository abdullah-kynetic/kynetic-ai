export {
  addHost,
  clearHostCache,
  getHost,
  HOST_LIMIT,
  hostAllowed,
  listHosts,
  markDnsVerified,
  removeHost,
  resolveHost,
  setCanonical,
  setRedirect,
  verifyRecord,
  type ResolvedHost,
  type TenantHost
} from './service';
export {
  PUBLIC_SUFFIXES,
  RESERVED_HOSTS,
  isApexHost,
  isInternalAddress,
  isReservedHost,
  normalizeHostname
} from './validation';
export {
  checkHostDns,
  dnsRecordsFor,
  DOMAINS_SETTINGS_PATH,
  PROBE_MAX_ATTEMPTS,
  probeHost,
  recheckHost,
  runHostsSweep,
  verifyHost,
  type HostErrorCode
} from './verify';
export {
  CUSTOM_HOST_NOT_FOUND_BODY,
  decideCustomHost,
  hostOnly,
  isPortalHost,
  type CustomHostDecision
} from './routing';
export { isPrivateAddress, StubDnsResolver, StubTlsProbe, stubDns, stubTls } from './providers';
