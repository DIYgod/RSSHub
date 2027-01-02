import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';

import { replacePlayers } from '@/utils/sudy-cms';

describe('replacePlayers', () => {
    it('replaces a PDF player with a link named after the file', () => {
        const $ = load('<p><span class="wp_pdf_player" pdfsrc="/_upload/a.pdf" sudyfile-attr="{\'title\':\'关于 A&B 的通知.pdf\'}"></span></p>', null, false);
        replacePlayers($);
        expect($.html()).toBe('<p><a href="/_upload/a.pdf">关于 A&amp;B 的通知.pdf</a></p>');
    });

    it('handles several players and a player without a title', () => {
        const $ = load('<div pdfsrc="/_upload/a.pdf"></div><p>text</p><div pdfsrc="/_upload/b.pdf" sudyfile-attr="{\'title\':\'b.pdf\'}"></div>', null, false);
        replacePlayers($);
        expect($.html()).toBe('<a href="/_upload/a.pdf">PDF</a><p>text</p><a href="/_upload/b.pdf">b.pdf</a>');
    });

    it('replaces a video player with a video tag', () => {
        const $ = load('<div class="wp_video_player" sudyplayer="wp_video_player" sudy-wp-src="/_upload/a.mp4"></div>', null, false);
        replacePlayers($);
        expect($.html()).toBe('<video controls="" src="/_upload/a.mp4"></video>');
    });
});
