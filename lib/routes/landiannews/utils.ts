import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import sanitizeHtml from 'sanitize-html';

import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.landiannews.com/';
const articleBaseUrl = 'https://www.landian.news/';

const getRenderedText = (html: string) => sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} });

const getPubDate = (dateGmt?: string, date?: string) => (dateGmt ? parseDate(dateGmt, 0) : date ? parseDate(date, 8) : undefined);

const fetchTaxonomy = async (slug: string, type: 'categories' | 'tags') => {
    const url = new URL(`wp-json/wp/v2/${type}`, rootUrl);
    url.searchParams.set('slug', slug);
    const taxonomyUrl = url.href;
    const cachedTaxonomy = await cache.tryGet(taxonomyUrl, async () => {
        const taxonomyData = await ofetch(taxonomyUrl);
        if (!taxonomyData[0] || !taxonomyData[0].id || !taxonomyData[0].name) {
            throw new Error(`${type} ${slug} not found`);
        }
        return { id: taxonomyData[0].id, name: taxonomyData[0].name };
    });
    return cachedTaxonomy;
};

const fetchCategory = async (categorySlug: string) => await fetchTaxonomy(categorySlug, 'categories');
const fetchTag = async (tagSlug: string) => await fetchTaxonomy(tagSlug, 'tags');

/* #region related section cleanup */

/** A single entry of the "相关内容" (related posts) block. */
interface RelatedEntry {
    href: string;
    title: string;
}

/** Minimal DOM node shape shared by cheerio / domhandler nodes. */
interface DomNode {
    type: string;
    name?: string;
    attribs?: Record<string, string>;
    data?: string;
    children?: DomNode[];
    parent?: DomNode | null;
    next?: DomNode | null;
    prev?: DomNode | null;
    sourceCodeLocation?: {
        startOffset: number;
        endOffset: number;
    };
}

interface CollectedRelated {
    entries: RelatedEntry[];
    nodes: DomNode[];
}

/** Elements that may hold the "相关内容" block heading. */
const relatedHeadingSelector = 'h1, h2, h3, h4, h5, h6, p, strong, b, span, div, dt, .message-heading, .title';

/** The heading must be exactly "相关内容" (optionally followed by a colon), never a body sentence. */
const relatedHeadingPattern = /^相关内容\s*[:：]?$/;

/** Wrappers that only exist to decorate the heading (icon, badge, ...). */
const headingContainerPattern = /message-box|message-style|message-content|notice|alert/i;

/** Card scopes that are known to host related posts. */
const relatedContainerPattern = /related|post-card|post-list|list-item|card/i;

/** Where to look for the title / link inside a related post card, in priority order. */
const relatedTitleSelectors = ['a.title', '.title', 'h1, h2, h3, h4, h5, h6', 'a[href]'];

const fallbackHeadingLabel = '相关内容：';

const normalizeText = (value: string): string => value.replaceAll(/\s+/g, ' ').trim();

const stripTags = (value: string): string => value.replaceAll(/<[^>]*>/g, ' ');

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const toCheerio = (cheerio: CheerioAPI, node: DomNode) => cheerio(node as never);

const isElementNode = (node: DomNode): boolean => node.type === 'tag';

const isWhitespaceNode = (node: DomNode): boolean => node.type === 'text' && !node.data?.trim();

const isMeaningfulNode = (node: DomNode): boolean => (node.type === 'text' ? Boolean(node.data?.trim()) : isElementNode(node));

const getTextContent = (node: DomNode): string => (node.type === 'text' ? (node.data ?? '') : (node.children ?? []).map((child) => getTextContent(child)).join(''));

/** Elements without any text (icons, spacers, ...) never belong to the article body. */
const isTextlessNode = (node: DomNode): boolean => isElementNode(node) && normalizeText(getTextContent(node)) === '';

/** Resolves a raw href against the news site, dropping unusable values. */
const resolveHref = (href?: string): string | undefined => {
    const raw = href?.trim();
    if (!raw || raw.startsWith('#')) {
        return undefined;
    }
    try {
        const url = new URL(raw, articleBaseUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return undefined;
        }
        return url.href;
    } catch {
        return undefined;
    }
};

/** Picks the visible title of a node, falling back to the `title` attribute of its anchor. */
const pickTitleText = (cheerio: CheerioAPI, node: DomNode, anchor: DomNode): string => {
    const text = normalizeText(toCheerio(cheerio, node).text());
    if (text) {
        return text;
    }
    const anchorTitle = toCheerio(cheerio, anchor).attr('title');
    return normalizeText(stripTags(anchorTitle ?? ''));
};

/** Builds an entry from a link element, using its text or `title` attribute as the title. */
const extractEntryFromAnchor = (cheerio: CheerioAPI, anchor: DomNode): RelatedEntry | undefined => {
    const href = resolveHref(toCheerio(cheerio, anchor).attr('href'));
    if (!href) {
        return undefined;
    }
    const title = pickTitleText(cheerio, anchor, anchor);
    return title ? { href, title } : undefined;
};

/** Builds an entry from a card-like scope (`article`, `li`, `div`, ...). */
const extractEntryFromScope = (cheerio: CheerioAPI, scope: DomNode): RelatedEntry | undefined => {
    const $scope = toCheerio(cheerio, scope);
    for (const selector of relatedTitleSelectors) {
        // `satisfies string` keeps this string-only argument distinct from an `Array#find`
        // callback reference; Cheerio's `find` still receives the exact selector text.
        for (const element of $scope.find(selector satisfies string).toArray()) {
            const node = element as unknown as DomNode;
            const $element = toCheerio(cheerio, node);
            const $closestAnchor = $element.closest('a[href]');
            const $anchor = $closestAnchor.length > 0 ? $closestAnchor.first() : $element.find('a[href]').first();
            const anchorNode = $anchor[0] as unknown as DomNode | undefined;
            if (!anchorNode) {
                continue;
            }
            const href = resolveHref($anchor.attr('href'));
            if (!href) {
                continue;
            }
            const title = pickTitleText(cheerio, node, anchorNode);
            if (!title) {
                continue;
            }
            return { href, title };
        }
    }
    return undefined;
};

/** Text that lives outside of any link inside a node (tells related lists from body paragraphs). */
const getStrayText = (node: DomNode): string => {
    let stray = '';
    const children = node.children ?? [];
    for (const child of children) {
        if (child.type === 'text') {
            stray += child.data ?? '';
        } else if (isElementNode(child) && child.name !== 'a') {
            stray += getStrayText(child);
        }
    }
    return normalizeText(stray);
};

const collectEntriesFromAnchors = (cheerio: CheerioAPI, anchors: DomNode[]): RelatedEntry[] => anchors.map((anchor) => extractEntryFromAnchor(cheerio, anchor)).filter((entry): entry is RelatedEntry => Boolean(entry));

const collectFromList = (cheerio: CheerioAPI, list: DomNode): RelatedEntry[] => {
    const $list = toCheerio(cheerio, list);
    const items = $list.children('li').toArray() as unknown as DomNode[];
    if (items.length > 0) {
        return items.map((item) => extractEntryFromScope(cheerio, item)).filter((entry): entry is RelatedEntry => Boolean(entry));
    }
    return collectEntriesFromAnchors(cheerio, $list.find('a[href]').toArray() as unknown as DomNode[]);
};

const collectFromParagraph = (cheerio: CheerioAPI, node: DomNode): RelatedEntry[] | null => {
    const $node = toCheerio(cheerio, node);
    const anchors = $node.find('a[href]').toArray() as unknown as DomNode[];
    // A paragraph holding text besides its links (e.g. "消息源：") is body content, not a related list.
    if (anchors.length === 0 || getStrayText(node)) {
        return null;
    }
    return collectEntriesFromAnchors(cheerio, anchors);
};

const collectFromContainer = (cheerio: CheerioAPI, node: DomNode): RelatedEntry[] | null => {
    const $node = toCheerio(cheerio, node);
    const articles = $node.find('article').toArray() as unknown as DomNode[];
    if (articles.length > 0) {
        return articles.map((article) => extractEntryFromScope(cheerio, article)).filter((entry): entry is RelatedEntry => Boolean(entry));
    }
    const anchors = $node.find('a[href]').toArray() as unknown as DomNode[];
    if (anchors.length === 0) {
        return null;
    }
    const isRelatedContainer = relatedContainerPattern.test($node.attr('class') ?? '');
    if (!isRelatedContainer && getStrayText(node)) {
        return null;
    }
    return collectEntriesFromAnchors(cheerio, anchors);
};

/**
 * Returns the entries of a sibling node of the heading, or `null` when the node does not belong
 * to the related section (an empty array means "part of the section, but no usable entry").
 */
const collectFromNode = (cheerio: CheerioAPI, node: DomNode): RelatedEntry[] | null => {
    switch (node.name) {
        case 'article': {
            const entry = extractEntryFromScope(cheerio, node);
            return entry ? [entry] : [];
        }
        case 'ul':
        case 'ol':
            return collectFromList(cheerio, node);
        case 'a': {
            const entry = extractEntryFromAnchor(cheerio, node);
            return entry ? [entry] : [];
        }
        case 'p':
            return collectFromParagraph(cheerio, node);
        case 'div':
        case 'section':
        case 'aside':
            return collectFromContainer(cheerio, node);
        default:
            return null;
    }
};

/** Walks the siblings right after the heading and collects every node of the related section. */
const collectRelatedNodes = (cheerio: CheerioAPI, headingBlock: DomNode): CollectedRelated => {
    const entries: RelatedEntry[] = [];
    const nodes: DomNode[] = [];
    let current = headingBlock.next ?? undefined;
    while (current) {
        if (isWhitespaceNode(current)) {
            current = current.next ?? undefined;
            continue;
        }
        // Comments (e.g. WordPress block markers) never terminate the section.
        if (current.type === 'comment') {
            current = current.next ?? undefined;
            continue;
        }
        const collected = collectFromNode(cheerio, current);
        if (collected === null) {
            break;
        }
        nodes.push(current);
        entries.push(...collected);
        current = current.next ?? undefined;
    }
    return { entries, nodes };
};

/** Finds the element that carries the exact "相关内容" heading text. */
const findRelatedHeading = (cheerio: CheerioAPI): DomNode | undefined => {
    for (const element of cheerio(relatedHeadingSelector).toArray()) {
        const node = element as unknown as DomNode;
        if (relatedHeadingPattern.test(normalizeText(toCheerio(cheerio, node).text()))) {
            return node;
        }
    }
    return undefined;
};

/** Climbs to the outermost wrapper that only holds the heading (e.g. the `message-box` div). */
const climbToHeadingBlock = (heading: DomNode): DomNode => {
    let block = heading;
    let parent = block.parent;
    while (parent && isElementNode(parent) && parent.name !== 'body' && parent.name !== 'html') {
        const others = (parent.children ?? []).filter((child) => child !== block && isMeaningfulNode(child));
        if (others.length > 0) {
            const isHeadingContainer = headingContainerPattern.test(parent.attribs?.class ?? '');
            const onlyDecorative = others.every((child) => isTextlessNode(child));
            if (!isHeadingContainer || !onlyDecorative) {
                break;
            }
        }
        block = parent;
        parent = block.parent;
    }
    return block;
};

/** Finds the outermost wrapper that becomes empty once the section is removed. */
const findEmptyWrapper = (headingBlock: DomNode, removedNodes: DomNode[]): DomNode | undefined => {
    const removed = new Set<DomNode>([headingBlock, ...removedNodes]);
    let wrapper: DomNode | undefined;
    let container = headingBlock.parent;
    while (container && isElementNode(container) && container.name !== 'body' && container.name !== 'html') {
        const hasRemainingContent = (container.children ?? []).some((child) => !removed.has(child) && isMeaningfulNode(child));
        if (hasRemainingContent) {
            break;
        }
        wrapper = container;
        container = container.parent;
    }
    return wrapper;
};

/** Keeps the first occurrence of every link. */
const dedupeEntries = (entries: RelatedEntry[]): RelatedEntry[] => {
    const seen = new Set<string>();
    const result: RelatedEntry[] = [];
    for (const entry of entries) {
        if (seen.has(entry.href)) {
            continue;
        }
        seen.add(entry.href);
        result.push(entry);
    }
    return result;
};

/**
 * Returns `true` when every DOM node strictly between `from` and `to` is trivia (whitespace text or
 * a comment). Any meaningful node, or an exhausted sibling chain, means the two nodes are not
 * adjacent in the markup and the removal must be skipped.
 */
const onlyTriviaBetween = (from: DomNode, to: DomNode): boolean => {
    let current = from.next ?? undefined;
    while (current && current !== to) {
        if (current.type !== 'comment' && !isWhitespaceNode(current)) {
            return false;
        }
        current = current.next ?? undefined;
    }
    return current === to;
};

/**
 * Character range to drop from the original markup, including the whitespace glued to the section.
 * Returns `undefined` when the nodes are not contiguous in the source, so that unrelated markup is
 * never dropped by accident.
 */
const getRemovalRange = (nodes: DomNode[]): { start: number; end: number } | undefined => {
    const spans: Array<{ node: DomNode; start: number; end: number }> = [];
    for (const node of nodes) {
        const location = node.sourceCodeLocation;
        if (!location) {
            return undefined;
        }
        spans.push({ node, start: location.startOffset, end: location.endOffset });
    }
    spans.sort((left, right) => left.start - right.start);
    const first = spans.at(0);
    const last = spans.at(-1);
    if (!first || !last) {
        return undefined;
    }
    // Contiguity is decided from the parsed DOM rather than by scrubbing the source string.
    for (let index = 1; index < spans.length; index += 1) {
        if (!onlyTriviaBetween(spans[index - 1].node, spans[index].node)) {
            return undefined;
        }
    }
    let start = first.start;
    let end = last.end;
    const previous = first.node.prev;
    if (previous && isWhitespaceNode(previous) && previous.sourceCodeLocation) {
        start = previous.sourceCodeLocation.startOffset;
    }
    const next = last.node.next;
    if (next && isWhitespaceNode(next) && next.sourceCodeLocation) {
        end = next.sourceCodeLocation.endOffset;
    }
    return { start, end };
};

const renderRelatedSection = (label: string, entries: RelatedEntry[]): string => {
    const items = entries.map((entry) => `<li><a href="${escapeHtml(entry.href)}">${escapeHtml(entry.title)}</a></li>`).join('');
    return `<p><strong>${escapeHtml(label)}</strong></p><ul>${items}</ul>`;
};

/**
 * Replaces the WordPress "相关内容" block of an article body with a clean list of related titles.
 * Everything outside of that block (article body, `<hr />`, source notes) is kept byte-for-byte by
 * slicing the original markup. When the block cannot be identified reliably the input is returned
 * unchanged.
 */
const cleanRelatedSection = (html: string): string => {
    if (!html || !html.includes('相关内容')) {
        return html;
    }
    const cheerio = load(html, { sourceCodeLocationInfo: true });
    const heading = findRelatedHeading(cheerio);
    if (!heading) {
        return html;
    }
    const headingBlock = climbToHeadingBlock(heading);
    const { entries, nodes } = collectRelatedNodes(cheerio, headingBlock);
    const relatedEntries = dedupeEntries(entries);
    if (relatedEntries.length === 0) {
        return html;
    }
    const wrapper = findEmptyWrapper(headingBlock, nodes);
    const range = getRemovalRange(wrapper ? [wrapper] : [headingBlock, ...nodes]);
    if (!range) {
        return html;
    }
    const label = normalizeText(toCheerio(cheerio, heading).text()) || fallbackHeadingLabel;
    return `${html.slice(0, range.start)}${renderRelatedSection(label, relatedEntries)}${html.slice(range.end)}`;
};

/* #endregion */

async function fetchNewsItems(apiUrl: string) {
    const data = await ofetch(apiUrl);

    return data.map((item) => ({
        title: getRenderedText(item.title.rendered),
        description: cleanRelatedSection(item.content?.rendered ?? ''),
        link: item.link,
        pubDate: getPubDate(item.date_gmt, item.date),
        author: item._embedded.author[0].name,
        category: item._embedded['wp:term'].flat().map((term) => term.name),
    }));
}

export { fetchCategory, fetchNewsItems, fetchTag };
