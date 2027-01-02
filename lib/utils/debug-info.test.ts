import { describe, expect, it } from 'vitest';

import { countPath } from '@/utils/debug-info';

describe('countPath', () => {
    it('counts the requests for a path', () => {
        const counts: Record<string, number> = {};
        countPath(counts, '/a');
        countPath(counts, '/b');
        countPath(counts, '/a');
        expect(counts).toEqual({ '/a': 2, '/b': 1 });
    });

    it('keeps at most 1000 paths, those with the most requests and the newest', () => {
        const counts: Record<string, number> = {};
        for (let i = 0; i < 3; i++) {
            countPath(counts, '/popular');
        }
        let most = 0;
        for (let i = 0; i < 5000; i++) {
            countPath(counts, `/once/${i}`);
            most = Math.max(most, Object.keys(counts).length);
        }
        expect(most).toBe(1000);
        expect(counts).toMatchObject({ '/popular': 3, '/once/4999': 1 });
        expect(counts).not.toHaveProperty('/once/0');
    });

    it('still counts the known paths when there is no room for new ones', () => {
        const counts = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`/known/${i}`, 1]));
        countPath(counts, '/known/0');
        expect(Object.keys(counts)).toHaveLength(1000);
        expect(counts['/known/0']).toBe(2);
    });

    it('leaves out paths longer than 512 characters', () => {
        const counts: Record<string, number> = {};
        const longest = '/'.padEnd(512, 'x');
        countPath(counts, longest);
        countPath(counts, `${longest}x`);
        expect(Object.keys(counts)).toEqual([longest]);
    });
});
