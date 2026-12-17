import { getEnv } from '../../env';
import { ProviderError } from '../errors';

// SPEC-5-06 section 9. Malware scan for a file a stranger attached to a form.
export type ScanResult = { result: 'clean' | 'infected'; signature?: string };

export interface ScanAdapter {
  scan(bytes: Uint8Array): Promise<ScanResult>;
}

/** The industry test string. Every scanner reports it; it does nothing. */
export const EICAR_TEST = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** Stub mode and tests: clean unless the bytes hold the EICAR test string. Never calls a provider. */
export class StubScanner implements ScanAdapter {
  async scan(bytes: Uint8Array): Promise<ScanResult> {
    const text = Buffer.from(bytes).toString('latin1');
    return text.includes(EICAR_TEST)
      ? { result: 'infected', signature: 'Eicar-Test-Signature' }
      : { result: 'clean' };
  }
}

let instance: ScanAdapter | undefined;

/**
 * Stub mode returns the stub. A real ClamAV daemon is a server change that needs Abdullah's yes
 * (OQ-5-11), so live mode with FORM_SCANNER=clamav is a config error, never a silent pass.
 */
export function getScanner(): ScanAdapter {
  if (instance) return instance;
  const env = getEnv();
  if (env.PROVIDER_MODE === 'stub' || env.NODE_ENV === 'test')
    return (instance = new StubScanner());
  throw new ProviderError('config', 'scanner_not_configured', 'No malware scanner is set up');
}

export function setScanner(adapter: ScanAdapter | undefined): void {
  instance = adapter;
}
