import { X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';

import { Agent } from 'undici';

import ofetch from '@/utils/ofetch';

let dispatcher: Agent | undefined;

// The board omits its RapidSSL intermediate. Only fetch it when the default chain fails.
export async function fetchBoard(url: string) {
    if (dispatcher) {
        return ofetch<string>(url, { dispatcher });
    }
    try {
        return await ofetch<string>(url, { retry: 0 });
    } catch (error) {
        const cause = error instanceof Error && error.cause instanceof Error && error.cause.cause;
        if (!(cause instanceof Error) || !('code' in cause) || cause.code !== 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
            throw error;
        }
    }

    const pem = await ofetch<string, 'text'>('https://cacerts.digicert.com/RapidSSLTLSRSACAG1.crt.pem', { responseType: 'text' });
    const intermediate = new X509Certificate(pem);
    const trusted = rootCertificates.some((cert) => {
        const root = new X509Certificate(cert);
        return intermediate.checkIssued(root) && intermediate.verify(root.publicKey);
    });
    if (!intermediate.ca || !trusted) {
        throw new Error('Could not verify the WMO Lead Centre intermediate certificate against a trusted root');
    }

    dispatcher ??= new Agent({ connect: { ca: [...rootCertificates, intermediate.toString()] } });
    return ofetch<string>(url, { dispatcher });
}
