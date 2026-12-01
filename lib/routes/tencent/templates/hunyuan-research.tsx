import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';
import type { StateBlock, StateInline, Token } from 'markdown-it';
import footnote from 'markdown-it-footnote';
import sanitize from 'sanitize-html';
import { parse } from 'smol-toml';
import temml from 'temml';

import { evaluateScriptData } from '@/utils/evaluate-script';
import MarkdownIt from '@/utils/markdown-it';

interface Card {
    type?: string;
    name?: string;
    label?: string;
    title?: string;
    headline?: string;
    description?: string;
    content?: string | Card[];
    footer?: string;
    prompt?: string;
    systemPrompt?: string;
    userInput?: string;
    question?: string;
    nickname?: string;
    role?: string;
    text?: string;
    url?: string;
    href?: string;
    media_src?: string;
    image_src?: string;
    file_src?: string;
    image_alt?: string;
    alt?: string;
    poster?: string;
    authorName?: string;
    authorTitle?: string;
    brandName?: string;
    buttons?: Card[];
    items?: Card[];
    images?: Card[];
    files?: Card[];
    tabs?: Card[];
    panels?: Card[];
    models?: Card[];
    model?: Card;
    scene?: Card;
    data?: Card;
}

interface Chart {
    baseOption: {
        xAxis: { name: string };
        yAxis: { name: string };
        series: Array<{ data: Array<{ name: string; value: [number, number] }> }>;
    };
}

async function restoreCharts(content: string) {
    const pattern = /^```echarts[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
    const charts = await Promise.all(
        Array.from(content.matchAll(pattern), async ([block, source]) => {
            const { baseOption } = await evaluateScriptData<Chart>(`const chart = (${source});`, 'chart');
            const rows = baseOption.series.flatMap((series) => series.data);
            const html = renderToString(
                <table>
                    <thead>
                        <tr>
                            <th>Model</th>
                            <th>{baseOption.xAxis.name}</th>
                            <th>{baseOption.yAxis.name}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr>
                                <td>{row.name}</td>
                                <td>{row.value[0]}</td>
                                <td>{row.value[1]}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            );
            return [block, html] as const;
        })
    );
    const replacements = new Map(charts);
    return content.replaceAll(pattern, (block) => replacements.get(block)!);
}

// The plugin's runtime supports markdown-it 15; its DefinitelyTyped signature still targets 14.
const markdown = MarkdownIt({ html: true, linkify: true }).use(footnote as never);

function safeUrl(value?: string) {
    if (!value) {
        return;
    }
    const url = URL.parse(value, 'https://hunyuan.tencent.com');
    return url && ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
}

function Text({ text }: { text?: string }) {
    return text ? raw(markdown.render(text)) : null;
}

function Media({ card }: { card: Card }) {
    const src = safeUrl(card.media_src || card.image_src || card.href);
    if (!src) {
        return null;
    }
    const video = card.type === 'video' || /\.(?:mp4|webm|m3u8)(?:[?#]|$)/i.test(src);
    return (
        <figure>
            {video ? <video controls preload="metadata" src={src} poster={safeUrl(card.poster)} /> : <img src={src} alt={card.alt || card.image_alt || ''} />}
            <figcaption>
                <Text text={card.title} />
                <Text text={card.description || card.footer} />
            </figcaption>
        </figure>
    );
}

function Content({ card }: { card: Card }) {
    if (card.type === 'image' && typeof card.content === 'string') {
        return <Media card={{ media_src: card.content }} />;
    }
    return (
        <>
            {typeof card.content === 'string' ? <Text text={card.content} /> : card.content?.map((item) => <Content card={item} />)}
            {card.files?.map((file) => (
                <p>
                    <a href={safeUrl(file.file_src)}>{file.name}</a>
                </p>
            ))}
            {card.images?.map((image) => (
                <Media card={image} />
            ))}
            {card.items?.map((item) => (
                <Media card={item} />
            ))}
            <Text text={card.footer} />
        </>
    );
}

function Model({ card }: { card: Card }) {
    return (
        <section>
            <h4>{card.name || card.title || card.label}</h4>
            <Content card={card} />
        </section>
    );
}

function Tab({ card }: { card: Card }) {
    return (
        <section>
            <h3>{card.label}</h3>
            <Text text={card.description} />
            {renderCard(card.name || '', card.data || {})}
        </section>
    );
}

function Compare({ card }: { card: Card }) {
    return (
        <>
            <Text text={card.prompt} />
            <Text text={card.systemPrompt} />
            <Text text={card.userInput} />
            {(card.nickname || card.role) && (
                <p>
                    <cite>{[card.nickname, card.role].filter(Boolean).join(' · ')}</cite>
                </p>
            )}
            <Content card={card} />
            {card.model && <Model card={card.model} />}
            {card.models?.map((model) => (
                <Model card={model} />
            ))}
            {card.panels?.map((panel) => (
                <Model card={panel} />
            ))}
        </>
    );
}

function Scene({ card }: { card: Card }) {
    return (
        <section>
            <h3>{card.headline || card.label}</h3>
            <Text text={card.scene?.question} />
            {card.scene && <Content card={card.scene} />}
        </section>
    );
}

function Testimonial({ card }: { card: Card }) {
    return (
        <blockquote>
            <Content card={card} />
            <p>
                <cite>{[card.brandName, card.authorName, card.authorTitle].filter(Boolean).join(' · ')}</cite>
            </p>
        </blockquote>
    );
}

const cardRenderers = new Map<string, (card: Card) => Child>([
    ['space', () => null],
    ['coverCard', (card) => <Media card={{ ...card, title: undefined }} />],
    [
        'buttonGroupCard',
        (card) =>
            card.buttons?.map((button) => (
                <p>
                    <a href={safeUrl(button.url)}>{button.text}</a>
                </p>
            )),
    ],
    ['testimonialSlider', (card) => card.items?.map((item) => <Testimonial card={item} />)],
    ['mediaGallerySwiper', (card) => card.items?.map((item) => <Media card={item} />)],
    ['tabContentCard', (card) => card.tabs?.map((tab) => <Tab card={tab} />)],
    ['tabChartCard', (card) => card.tabs?.map((tab) => <Model card={tab} />)],
    ['videoSwiper', (card) => <Content card={card} />],
    ['videoList', (card) => <Content card={card} />],
    ['VideoList', (card) => <Content card={card} />],
    ['imageGroup', (card) => <Content card={card} />],
    ['scenePillBar', (card) => card.items?.map((item) => <Scene card={item} />)],
    ['ModelCompareCard', (card) => <Compare card={card} />],
    ['TabCompareCard', (card) => <Compare card={card} />],
    ['TranslationEvaluation', (card) => <Compare card={card} />],
    ['TabInfoCard', (card) => <Compare card={card} />],
    ['DocChatCard', (card) => <Compare card={card} />],
]);

function renderCard(name: string, card: Card) {
    const render = cardRenderers.get(name);
    if (!render) {
        throw new Error(`Unsupported Hunyuan article component: ${name}`);
    }
    return render(card);
}

function blockRule(state: StateBlock, start: number, end: number, silent: boolean) {
    const line = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]);
    const match = /^@@@[ \t]*(\w+)\s*$/.exec(line);
    if (!match) {
        return false;
    }
    if (silent) {
        return true;
    }
    let next = start + 1;
    while (next < end && state.src.slice(state.bMarks[next], state.eMarks[next]).trim() !== '@@@') {
        next++;
    }
    if (next === end) {
        throw new Error(`Unclosed Hunyuan article component: ${match[1]}`);
    }
    state.push('hunyuan_card', '', 0);
    const token = state.tokens.at(-1)!;
    token.info = match[1];
    token.content = state.getLines(start + 1, next, 0, false);
    state.line = next + 1;
    return true;
}

function mathRule(state: StateInline, silent: boolean) {
    const start = state.pos;
    if (state.src[start] !== '$') {
        return false;
    }
    const delimiter = state.src.startsWith('$$', start) ? '$$' : '$';
    const end = state.src.indexOf(delimiter, start + delimiter.length);
    if (end === -1) {
        return false;
    }
    if (!silent) {
        state.push('hunyuan_math', '', 0);
        const token = state.tokens.at(-1)!;
        token.content = state.src.slice(start + delimiter.length, end);
        token.markup = delimiter;
    }
    state.pos = end + delimiter.length;
    return true;
}

function emphasisRule(state: StateInline, silent: boolean) {
    const start = state.src.slice(state.pos, state.pos + 2);
    if (start !== '!!' && start !== '*!') {
        return false;
    }
    const end = state.src.indexOf(start === '!!' ? '!!' : '!*', state.pos + 2);
    if (end === -1) {
        return false;
    }
    if (!silent) {
        state.push('hunyuan_emphasis', '', 0);
        const token = state.tokens.at(-1)!;
        const value = state.src.slice(state.pos + 2, end);
        const text = start === '!!' ? value.replace(/^#[\da-f]{6}\s*/i, '').replace(/^!\d+\s*/, '') : value.replace(/^\d+\s*/, '');
        const children: Token[] = [];
        state.md.inline.parse(text, state.md, state.env, children);
        token.children = children;
    }
    state.pos = end + 2;
    return true;
}

function alignmentRule(state: StateBlock, start: number) {
    const line = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]);
    if (!/^:::(?:[ \t]+(?:center|left|right))?[ \t]*$/.test(line)) {
        return false;
    }
    state.line = start + 1;
    return true;
}

markdown.block.ruler.before('fence', 'hunyuan_card', blockRule, { alt: ['paragraph', 'reference', 'blockquote'] });
markdown.block.ruler.before('fence', 'hunyuan_alignment', alignmentRule, { alt: ['paragraph'] });
markdown.inline.ruler.before('escape', 'hunyuan_math', mathRule);
markdown.inline.ruler.before('emphasis', 'hunyuan_emphasis', emphasisRule);
markdown.renderer.rules.hunyuan_card = (tokens, index) => renderToString(renderCard(tokens[index].info, parse(tokens[index].content)));
markdown.renderer.rules.hunyuan_math = (tokens, index) => temml.renderToString(tokens[index].content, { displayMode: tokens[index].markup === '$$', throwOnError: false });
markdown.renderer.rules.hunyuan_emphasis = (tokens, index, options, env) => renderToString(<strong>{raw(markdown.renderer.renderInline(tokens[index].children!, options, env))}</strong>);

const mathTags = [
    'math',
    'semantics',
    'annotation',
    'mrow',
    'mi',
    'mo',
    'mn',
    'mtext',
    'ms',
    'mspace',
    'msup',
    'msub',
    'msubsup',
    'mfrac',
    'msqrt',
    'mroot',
    'mtable',
    'mtr',
    'mtd',
    'munder',
    'mover',
    'munderover',
    'mstyle',
    'mpadded',
    'mphantom',
    'menclose',
    'mmultiscripts',
    'mprescripts',
    'none',
];

export async function renderDescription(content: string, summary?: string) {
    const normalized = content.replaceAll(/^@@@\nspace[ \t]+height[ \t]*=[ \t]*\d+[ \t]*\n@@@/gm, '').replaceAll(/\[\^([^\]\n]+)\]/g, (_, label: string) => `[^${label.replaceAll(/\s+/g, '-')}]`);
    const body = await restoreCharts(normalized);
    const html = renderToString(
        <>
            <Text text={summary} />
            <Text text={body} />
        </>
    );
    return sanitize(html, {
        transformTags: { h1: 'h2' },
        allowedTags: [...sanitize.defaults.allowedTags, ...mathTags, 'img', 'video', 'audio', 'source'],
        allowedAttributes: {
            ...sanitize.defaults.allowedAttributes,
            '*': ['id'],
            img: ['src', 'alt', 'width', 'height'],
            video: ['src', 'poster', 'controls', 'preload', 'width', 'height'],
            audio: ['src', 'controls'],
            source: ['src', 'type'],
            math: ['xmlns', 'display'],
            annotation: ['encoding'],
            ...Object.fromEntries(
                mathTags
                    .filter((tag) => tag !== 'math' && tag !== 'annotation')
                    .map((tag) => [
                        tag,
                        [
                            'mathvariant',
                            'displaystyle',
                            'scriptlevel',
                            'stretchy',
                            'fence',
                            'separator',
                            'lspace',
                            'rspace',
                            'rowalign',
                            'columnalign',
                            'rowspacing',
                            'columnspacing',
                            'width',
                            'height',
                            'depth',
                            'voffset',
                            'linethickness',
                            'accent',
                            'accentunder',
                            'notation',
                            'intent',
                        ],
                    ])
            ),
        },
    });
}
