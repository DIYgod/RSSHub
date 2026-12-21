import type { Response } from 'patchright';

import CaptchaError from '@/errors/types/captcha';
import type { Data, Route } from '@/types';
import { getPlaywrightPage } from '@/utils/playwright';

const isUserInfoResponse = (response: Response) => response.ok() && new URL(response.url()).pathname.startsWith('/live_api/baseuser/userinfo/byid');

async function getUserInfo(response: Response): Promise<{ name?: string; requiresCaptcha: boolean } | undefined> {
    try {
        const { data } = await response.json();
        return { name: data?.userInfo?.name, requiresCaptcha: data?.result === 400002 };
    } catch {
        // Optional user-info responses must not replace the main profile response.
        return;
    }
}

const allowedResourceTypes = new Set(['document', 'script', 'xhr', 'fetch']);

export const route: Route = {
    name: 'Profile',
    path: '/profile/:principalId',
    radar: [
        {
            source: ['kuaishou.com/profile/:principalId'],
            target: '/profile/:principalId',
        },
    ],
    parameters: {
        principalId: '用户 id, 可在主页中找到',
    },
    example: '/kuaishou/profile/3xk46q9cdnvgife',
    maintainers: ['GuoChen-thlg'],
    url: 'kuaishou.com/profile/:principalId',
    description: `::: tip
The profile page of the user, which contains the user's information, videos, and other information.
:::`,
    features: { requirePuppeteer: true },
    handler,
};

async function handler(ctx) {
    const { principalId } = ctx.req.param();
    // The default browser closes 30s after launch, before the 30s wait below can time out, so own its lifetime
    const { page, destroy } = await getPlaywrightPage('https://www.kuaishou.com', { noGoto: true, closeTimeout: 0 });
    try {
        await page.route('**/*', (route) => (allowedResourceTypes.has(route.request().resourceType()) ? route.continue() : route.abort()));
        await page.goto('https://www.kuaishou.com', {
            waitUntil: 'domcontentloaded',
        });
        let userInfoResponse: Response | undefined;
        page.on('response', (response) => {
            if (isUserInfoResponse(response)) {
                userInfoResponse = response;
            }
        });
        const [response] = await Promise.all([
            page.waitForResponse((response) => response.ok() && new URL(response.url()).pathname.startsWith('/live_api/profile/public'), { timeout: 30000 }),
            page.goto(`https://live.kuaishou.com/profile/${principalId}`, { waitUntil: 'domcontentloaded' }),
        ]);
        const resData = (await response.json()).data;
        const empty = resData?.list?.length === 0;
        // The works list can arrive first. Only delay an empty feed to check for a challenge.
        if (empty && !userInfoResponse) {
            try {
                userInfoResponse = await page.waitForResponse(isUserInfoResponse, { timeout: 5000 });
            } catch (error) {
                if (!(error instanceof Error && error.name === 'TimeoutError')) {
                    throw error;
                }
            }
        }
        const userInfo = userInfoResponse && (await getUserInfo(userInfoResponse));
        if (empty && userInfo?.requiresCaptcha) {
            throw new CaptchaError('快手要求完成验证码验证，暂时无法获取作品，请稍后再试');
        }

        const data: Data = {
            title: userInfo?.name ?? `${principalId}的作品 - 快手`,
            // description: JSON.stringify(resData),
            item:
                resData?.list?.map((item) => ({
                    // title: '',
                    author: item.author.name,
                    description: `<video controls preload="metadata" poster="${item.poster}">
                    <source src="${item.playUrl}" type="video/mp4">
                </video>`,
                    // link: '',
                    id: item.id,
                    guid: item.id,
                    banner: item.poster,
                    media: {
                        content: { url: item.playUrl },
                    },
                })) || [],
        };
        return data;
    } finally {
        await destroy();
    }
}
