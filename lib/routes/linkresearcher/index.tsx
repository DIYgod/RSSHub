import crypto from 'node:crypto';

import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import type { DetailResponse, SearchResultItem } from './types';

const renderBilingual = (zh: string[] = [], en: string[]) =>
    renderToString(
        <>
            {en.map((enText, index) => (
                <>
                    {index === 0 ? null : <br />}
                    <p>{enText}</p>
                    <p>{zh[index]}</p>
                </>
            ))}
        </>
    );

const baseURL = 'https://www.linkresearcher.com';
const apiURL = `${baseURL}/api`;

// the key the site's commonsChunk.js derives to sign its API requests
const signKey = 'saKwweO00iS44mW8';
const sign = () => {
    const nonce = crypto.randomUUID();
    const timestamp = Temporal.Now.instant().epochMilliseconds;
    const cipher = crypto.createCipheriv('aes-128-ecb', signKey, null);
    return { signData: cipher.update(`${nonce}&${timestamp}`, 'utf8', 'hex') + cipher.final('hex'), nonce, timestamp };
};

const categoryMap = { theses: '论文', information: '新闻', careers: '职业' } as const;
const isCategory = (value: string): value is keyof typeof categoryMap => Object.hasOwn(categoryMap, value);

export const route: Route = {
    name: 'Articles',
    path: '/:params',
    example: '/linkresearcher/category=theses&columns=Nature%20导读&subject=生物',
    maintainers: ['y9c', 'KarasuShin'],
    handler,
    view: ViewType.Articles,
    categories: ['journal'],
    parameters: {
        params: {
            description: 'search parameters, support `category`, `subject`, `columns`, `query`',
        },
    },
    zh: {
        name: '文章',
    },
    'zh-TW': {
        name: '文章',
    },
};

async function handler(ctx: Context): Promise<Data> {
    const params = ctx.req.param('params');
    const filters = new URLSearchParams(params);

    const subject = filters.get('subject');
    const columns = filters.get('columns');
    const query = filters.get('query') ?? '';
    const category = filters.get('category') ?? 'theses';

    if (!isCategory(category)) {
        throw new InvalidParameterError('Invalid category');
    }
    let title: string = categoryMap[category];

    const token = crypto.randomUUID();

    const data = {
        filters: {
            status: true,
            subject: subject || undefined,
            columns: columns || undefined,
        },
    };

    if (subject) {
        title += `「${subject}」`;
    }

    if (columns) {
        title += `「${columns}」`;
    }

    const dataURL = `${baseURL}/api/${category === 'careers' ? 'articles' : category}/search`;
    const pageResponse = await ofetch<{
        hits: SearchResultItem[];
    }>(dataURL, {
        method: 'POST',
        headers: {
            'content-type': 'application/json; charset=UTF-8',
            'x-xsrf-token': token,
            cookie: `XSRF-TOKEN=${token}`,
        },
        params: {
            ...sign(),
            from: 0,
            size: 20,
            type: category === 'careers' ? 'CAREER' : 'SEARCH',
        },
        body: {
            ...data,
            query,
        },
    });

    const items = await pMap(
        pageResponse.hits,
        (item) => {
            const link = `${baseURL}/${category}/${item.id}`;
            return cache.tryGet(link, async () => {
                const response = await ofetch<DetailResponse>(`${apiURL}/${category === 'theses' ? 'theses' : 'information'}/${item.id}`, {
                    responseType: 'json',
                    params: sign(),
                });

                const dataItem: DataItem = {
                    title: response.title,
                    pubDate: parseDate(response.onlineTime),
                    link,
                    image: response.cover,
                    category: response.tags,
                    description: 'zhTextList' in response && 'enTextList' in response && response.enTextList.length > 0 ? renderBilingual(response.zhTextList, response.enTextList) : response.content,
                };

                if ('paperList' in response) {
                    const { doi, authors } = response.paperList[0];
                    dataItem.doi = doi;
                    dataItem.author = authors.map((author) => ({ name: author }));
                }

                return dataItem;
            });
        },
        { concurrency: 3 }
    );

    return {
        title: `领研 | ${title}`,
        description:
            '领研是链接华人学者的人才及成果平台。领研为国内外高校、科研机构及科技企业提供科研人才招聘服务，也是青年研究者的职业发展指导及线上培训平台；研究者还可将自己的研究论文上传至领研，与超过五十万华人学者分享工作的最新进展。',
        image: `${baseURL}/assets/images/logo-app.png`,
        link: baseURL,
        item: items,
    };
}
