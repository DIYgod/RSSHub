import { load } from 'cheerio';
import CryptoJS from 'crypto-js';

import { config } from '@/config';
import { solveWafChallenge } from '@/routes/juejin/utils';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';

export const rootUrl = 'https://www.36kr.com';

export const getInitialState = (html: string) => {
    const stateMatch = /window\.initialState=(\{.*\})/.exec(html);
    if (!stateMatch) {
        throw new Error('36kr page does not contain initial state. The source may be serving an anti-bot challenge.');
    }

    const state = JSON.parse(stateMatch[1]);
    if (!state.isEncrypt) {
        return state;
    }

    return JSON.parse(
        CryptoJS.AES.decrypt(state.state, CryptoJS.enc.Utf8.parse('efabccee-b754-4c'), {
            mode: CryptoJS.mode.ECB,
            padding: CryptoJS.pad.Pkcs7,
        }).toString(CryptoJS.enc.Utf8)
    );
};

export const ProcessItem = (item) =>
    cache.tryGet(item.link, async () => {
        const detailResponse = await ofetch(item.link, { headers: await getWafHeaders() });

        const cipherTextList = detailResponse.match(/\{"state":"(.*)","isEncrypt":true\}/) ?? [];

        if (cipherTextList.length === 0) {
            const $ = load(detailResponse);
            item.author = $('.article-title-icon .item-a').text();
            item.description = $('div.articleDetailContent').html();
        } else {
            const key = CryptoJS.enc.Utf8.parse('efabccee-b754-4c');
            const content = JSON.parse(
                CryptoJS.AES.decrypt(cipherTextList[1], key, {
                    mode: CryptoJS.mode.ECB,
                    padding: CryptoJS.pad.Pkcs7,
                }).toString(CryptoJS.enc.Utf8)
            ).articleDetail.articleDetailData.data;
            item.author = content.author;
            item.description = content.widgetContent;
        }

        return item;
    });

const getWafTokenId = () =>
    cache.tryGet(
        '36kr:_waftokenid',
        async () => {
            const captchaResponse = await ofetch(rootUrl, {
                headers: {
                    'User-Agent': config.ua,
                },
            });

            const $ = load(captchaResponse);
            const payload = $('script')
                .text()
                .match(/atob\('(.*?)'\)\),/)?.[1];
            if (!payload) {
                return;
            }

            const response = solveWafChallenge(payload);

            const tokenIdResponse = await ofetch.raw(rootUrl, {
                headers: {
                    Cookie: `_wafchallengeid=${response};`,
                    'User-Agent': config.ua,
                },
                redirect: 'manual',
            });

            const _wafTokenId = tokenIdResponse.headers
                .getSetCookie()
                .find((cookie) => cookie.startsWith('_waftokenid='))
                ?.split(';', 1)[0]
                .split('=', 2)[1];

            return _wafTokenId;
        },
        300, // server-provided value
        false
    );

export const getWafHeaders = async () => {
    const wafTokenId = await getWafTokenId();
    return {
        'User-Agent': config.ua,
        ...(wafTokenId && { Cookie: `_waftokenid=${wafTokenId}` }),
    };
};
