import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';
import JSON5 from 'json5';
import type { Token } from 'markdown-it';
import footnote from 'markdown-it-footnote';
import sanitize from 'sanitize-html';
import { parse } from 'smol-toml';
import temml from 'temml';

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

function renderChart(source: string) {
    const { baseOption } = JSON5.parse<Chart>(source);
    return renderToString(
        <table>
            <thead>
                <tr>
                    <th>Model</th>
                    <th>{baseOption.xAxis.name}</th>
                    <th>{baseOption.yAxis.name}</th>
                </tr>
            </thead>
            <tbody>
                {baseOption.series
                    .flatMap((series) => series.data)
                    .map((row) => (
                        <tr>
                            <td>{row.name}</td>
                            <td>{row.value[0]}</td>
                            <td>{row.value[1]}</td>
                        </tr>
                    ))}
            </tbody>
        </table>
    );
}

// The plugin's runtime supports markdown-it 15; its DefinitelyTyped signature still targets 14.
const markdown = MarkdownIt({ html: true, linkify: true }).use(footnote as never);

function normalizeFootnoteLabel(source: string, start: number, end: number) {
    const label = /^\[\^([^\]\n]+)\]/.exec(source.slice(start, end))?.[1];
    // Keep the label width so markdown-it's source offsets stay valid.
    return label && /\s/.test(label) ? source.slice(0, start + 2) + label.replaceAll(/\s/g, '-') + source.slice(start + 2 + label.length) : source;
}

const blockFootnoteRuler = markdown.block.ruler;
const { fn: footnoteDefinition, alt: footnoteDefinitionAlt } = blockFootnoteRuler.__rules__[blockFootnoteRuler.__find__('footnote_def')];
blockFootnoteRuler.at(
    'footnote_def',
    (state, start, end, silent) => {
        const source = state.src;
        state.src = normalizeFootnoteLabel(source, state.bMarks[start] + state.tShift[start], state.eMarks[start]);
        const parsed = footnoteDefinition(state, start, end, silent);
        state.src = source;
        return parsed;
    },
    { alt: footnoteDefinitionAlt }
);

const inlineFootnoteRuler = markdown.inline.ruler;
const { fn: footnoteReference } = inlineFootnoteRuler.__rules__[inlineFootnoteRuler.__find__('footnote_ref')];
inlineFootnoteRuler.at('footnote_ref', (state, silent) => {
    const source = state.src;
    state.src = normalizeFootnoteLabel(source, state.pos, state.posMax);
    const parsed = footnoteReference(state, silent);
    state.src = source;
    return parsed;
});

function safeUrl(value?: string) {
    return value ? new URL(value).href : undefined;
}

function Text({ text }: { text?: string }) {
    return text ? raw(markdown.render(text)) : null;
}

function Media({ card }: { card: Card }) {
    const src = safeUrl(card.media_src || card.image_src);
    return (
        <figure>
            {card.type === 'video' ? <video controls preload="metadata" src={src} poster={safeUrl(card.poster)} /> : <img src={src} alt={card.alt || card.image_alt || ''} />}
            <figcaption>
                <Text text={card.title} />
                <Text text={card.description || card.footer} />
            </figcaption>
        </figure>
    );
}

function Content({ card }: { card: Card }) {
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

function Compare({ card }: { card: Card }) {
    return (
        <>
            <Text text={card.prompt} />
            <Text text={card.systemPrompt} />
            <Text text={card.userInput} />
            {(card.nickname || card.role) && (
                <p>
                    <cite>{[card.nickname, card.role].join(' · ')}</cite>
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

function renderCard(name: string, source: Card | string): Child {
    const card: Card = typeof source === 'string' ? parse(source) : source;
    switch (name) {
        case 'coverCard':
            return <Media card={{ ...card, title: undefined }} />;
        case 'buttonGroupCard':
            return card.buttons?.map((button) => (
                <p>
                    <a href={safeUrl(button.url)}>{button.text}</a>
                </p>
            ));
        case 'testimonialSlider':
            return card.items?.map((item) => (
                <blockquote>
                    <Content card={item} />
                    <p>
                        <cite>{[item.brandName, item.authorName, item.authorTitle].filter(Boolean).join(' · ')}</cite>
                    </p>
                </blockquote>
            ));
        case 'mediaGallerySwiper':
            return card.items?.map((item) => <Media card={item} />);
        case 'tabContentCard':
            return card.tabs?.map((tab) => (
                <section>
                    <h3>{tab.label}</h3>
                    <Text text={tab.description} />
                    {renderCard(tab.name!, tab.data!)}
                </section>
            ));
        case 'tabChartCard':
            return card.tabs?.map((tab) => <Model card={tab} />);
        case 'scenePillBar':
            return card.items?.map((item) => (
                <section>
                    <h3>{item.headline}</h3>
                    <Text text={item.scene?.question} />
                    <Content card={item.scene!} />
                </section>
            ));
        case 'videoSwiper':
        case 'videoList':
        case 'VideoList':
        case 'imageGroup':
            return <Content card={card} />;
        case 'ModelCompareCard':
        case 'TabCompareCard':
        case 'TranslationEvaluation':
        case 'TabInfoCard':
        case 'DocChatCard':
            return <Compare card={card} />;
        default:
            return null;
    }
}

markdown.block.ruler.before(
    'fence',
    'hunyuan_card',
    (state, start, end, silent) => {
        const match = /^@@@[ \t]*(\w+)\s*$/.exec(state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]));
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
        state.push('hunyuan_card', '', 0);
        const token = state.tokens.at(-1)!;
        token.info = match[1];
        token.content = state.getLines(start + 1, next, 0, false);
        state.line = next + 1;
        return true;
    },
    { alt: ['paragraph', 'reference', 'blockquote'] }
);
markdown.block.ruler.before(
    'fence',
    'hunyuan_alignment',
    (state, start) => {
        if (!/^:::(?:[ \t]+(?:center|left|right))?[ \t]*$/.test(state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]))) {
            return false;
        }
        state.line = start + 1;
        return true;
    },
    { alt: ['paragraph'] }
);
markdown.inline.ruler.before('escape', 'hunyuan_math', (state, silent) => {
    const start = state.pos;
    if (state.src[start] !== '$') {
        return false;
    }
    const delimiter = state.src.startsWith('$$', start) ? '$$' : '$';
    const end = state.src.indexOf(delimiter, start + delimiter.length);
    if (end === -1) {
        return false;
    }
    const content = state.src.slice(start + delimiter.length, end);
    if (delimiter === '$' && /^[ \t]|\s$|[\p{Script=Han}，；：！？、]/u.test(content)) {
        return false;
    }
    if (!silent) {
        state.push('hunyuan_math', '', 0);
        const token = state.tokens.at(-1)!;
        token.content = content;
        token.markup = delimiter;
    }
    state.pos = end + delimiter.length;
    return true;
});
markdown.inline.ruler.before('emphasis', 'hunyuan_emphasis', (state, silent) => {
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
        const children: Token[] = [];
        state.md.inline.parse(start === '!!' ? value.replace(/^#[\da-f]{6}\s*/i, '').replace(/^!\d+\s*/, '') : value.replace(/^\d+\s*/, ''), state.md, state.env, children);
        token.children = children;
    }
    state.pos = end + 2;
    return true;
});
const renderFence = markdown.renderer.rules.fence;
markdown.renderer.rules.fence = (tokens, index, options, env, renderer) => (tokens[index].info === 'echarts' ? renderChart(tokens[index].content) : renderFence(tokens, index, options, env, renderer));
markdown.renderer.rules.hunyuan_card = (tokens, index) => renderToString(renderCard(tokens[index].info, tokens[index].content));
markdown.renderer.rules.hunyuan_math = (tokens, index) => temml.renderToString(tokens[index].content, { displayMode: tokens[index].markup === '$$' });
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

export function renderDescription(content: string, summary?: string) {
    const body = content.replaceAll(/^@@@\nspace[ \t]+height[ \t]*=[ \t]*\d+[ \t]*\n@@@/gm, '');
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
