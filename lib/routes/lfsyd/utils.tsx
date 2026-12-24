import { load } from 'cheerio';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import type { DataItem } from '@/types';
import got from '@/utils/got';
import { md5 } from '@/utils/hash';

const rootUrl = 'https://www.iyingdi.com';
const infoUrL = 'https://api.iyingdi.com/web/post/info';

const ProcessFeed = async (cache, articleList) => {
    const items = await pMap(
        articleList,
        async (item: DataItem & { link: string; postId: number }) => {
            const detail = await cache.tryGet(item.link, async () => {
                const infoForm = {
                    post_id: item.postId,
                    timestamp: '',
                };
                const { body } = await got({
                    method: 'post',
                    url: infoUrL,
                    headers: {
                        Host: 'api.iyingdi.com',
                        'Login-Token': 'nologin',
                        Origin: rootUrl,
                        Platform: 'pc',
                        Referer: `${rootUrl}/`,
                    },
                    form: ProcessForm(infoForm),
                });
                return { description: cleanHtml(JSON.parse(body).post.content) };
            });
            return { ...item, ...detail };
        },
        { concurrency: 3 }
    );

    return items;
};

const ProcessForm = (form, type?) => {
    const key = type ? '8a11ed3712b699e749185674f1dc20b4' : 'b8d5b38577b8bb382b0c783b474b95f9';
    form.key = key;
    form.timestamp = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
    form.sign = md5(new URLSearchParams(form).toString());
    delete form.key;
    return form;
};

const cleanHtml = (htmlString) => {
    const regex = /(<p>|<div>)(.*?)<strong>(标准|狂野)日报投稿.*?<\/strong>(.*?)(<\/p>|<\/div>)(.|\n)*$/;
    const $ = load(htmlString.replace(regex, ''));

    $('.yingdi-car,.bbspost,.deck-set').each((i, e) => {
        const className = $(e).attr('class');
        const dataId = $(e).attr('data-id');
        const decksUrl = `${rootUrl}/web/tools/hearthstone/decks/setdetail?setid=${dataId}`;
        const url = className === 'yingdi-card bbspost' ? `${rootUrl}/tz/post/${dataId}` : decksUrl;
        const time = $(e).find('.card-status .time').text();
        $(e)
            .find('.card-info .title')
            .text((i, c) => `${c} ${time}`);
        $(e).find('.card-status').remove();
        $(e)
            .find('.card-info')
            .wrap(renderToString(<a href={url}></a>));
    });

    $('.yingdi-image.gif').each((i, e) => {
        const imgsrc = $(e).attr('data-original');
        $(e).attr('src', imgsrc);
    });

    $('.yingdi-audio').each((i, e) => {
        $(e).find('.audio-cover').remove();
        $(e).find('.audio-area.hidden').attr('class', 'audio-area');
    });

    $('.yingdi-video iframe').each((i, e) => {
        const bvid = $(e)
            .attr('src')!
            .match(/bvid=(.*?)&/)?.[1];
        if (!bvid) {
            return;
        }

        const url = `https://www.bilibili.com/video/${bvid}`;
        $(e).after(
            renderToString(
                <p>
                    <a href={url}>{url}</a>
                </p>
            )
        );
    });

    // Remove author avatar cards.
    $('.yingdi-card.user').each((i, e) => {
        $(e).prev('p').remove();
        $(e).remove();
    });
    // Remove deck copy controls.
    $('.action-button').remove();
    // Remove voting controls.
    $('.yingdi-ballot').remove();
    $('hr').remove();
    return $.html();
};

export { ProcessFeed, ProcessForm };
