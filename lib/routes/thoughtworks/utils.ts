import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';

export const baseUrl = 'https://www.thoughtworks.com';

export const getPdfLength = (pdfUrl: string) =>
    cache.tryGet(`thoughtworks:pdf-length:${pdfUrl}`, async () => {
        // The CDN gzips PDFs for clients that accept it and then omits Content-Length, so ask for the raw bytes.
        const response = await ofetch.raw(pdfUrl, {
            method: 'HEAD',
            headers: { 'accept-encoding': 'identity' },
        });
        const length = response.headers.get('content-length');
        return length ? Number(length) : undefined;
    });

export const formatSize = (bytes?: number) => (bytes ? ` (${(bytes / 1024 / 1024).toFixed(1)} MB)` : '');

export const cleanContent = ($: CheerioAPI, content: Cheerio<Element>) => {
    // Drop the empty spacer paragraphs the CMS puts between real ones.
    content
        .find('p')
        .filter((_, p) => $(p).text().trim() === '' && $(p).find('img, a').length === 0)
        .remove();
    content.find('a[href]').each((_, anchor) => {
        $(anchor).attr('href', new URL($(anchor).attr('href')!, baseUrl).href);
    });
    return content.html()?.trim();
};
