import type { CheerioAPI } from 'cheerio';

// Sudy CMS, used by many universities, puts PDF files and videos in tags that stay empty until its script runs.
export const replacePlayers = ($: CheerioAPI) => {
    $('[pdfsrc]').each((_, element) => {
        const player = $(element);
        const title = player.attr('sudyfile-attr')?.match(/'title':'(.+?)'/)?.[1] ?? 'PDF';
        player.replaceWith($('<a>').attr('href', player.attr('pdfsrc')).text(title));
    });
    $('[sudy-wp-src]').each((_, element) => {
        const player = $(element);
        player.replaceWith($('<video controls>').attr('src', player.attr('sudy-wp-src')));
    });
};
