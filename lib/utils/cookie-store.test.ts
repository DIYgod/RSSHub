import { describe, expect, it } from 'vitest';

import { getCookieHeader, setCookieJar } from '@/utils/cookie-store';

describe('cookie store', () => {
    it('converts Netscape cookie entries to a request header', () => {
        setCookieJar('# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t0\ta\t1\n');
        expect(getCookieHeader('www.example.com')).toBe('a=1');
    });

    it('rejects non-empty content without cookie entries', () => {
        expect(() => setCookieJar('invalid')).toThrow('Netscape');
    });
});
