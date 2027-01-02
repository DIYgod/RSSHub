import { renderToString } from 'hono/jsx/dom/server';

import { md5 } from '@/utils/hash';

const generateRequestHeaders = () => {
    const now = Math.round(Temporal.Now.instant().epochMilliseconds / 1000);
    return {
        'Accept-Language': 'zh-CN',
        'X-Client-Platform': 'WechatMiniprogram',
        'X-Client-DeviceId': md5(String(now)),
    };
};

const generateProductItem = (product) => {
    const {
        productFullId,
        name,
        productType,
        measureText,
        priceDisplay: { currentPrice, originalPrice },
        images,
    } = product;
    const isFamilyOffer = currentPrice && originalPrice;

    return {
        title: `${name} ${productType} - \u{000A5}${currentPrice}`,
        description: renderToString(
            <>
                <p>名称：{name}</p>
                <p>类型：{productType}</p>
                <p>尺寸：{measureText}</p>
                {isFamilyOffer ? (
                    <>
                        <p>会员价格：¥{currentPrice}</p>
                        <p>非会员价格：¥{originalPrice}</p>
                    </>
                ) : (
                    <p>价格：¥{currentPrice}</p>
                )}
                <p>
                    {images.map((image) => (
                        <img src={image.url} />
                    ))}
                </p>
            </>
        ),
        link: `https://www.ikea.cn/cn/zh/p/${productFullId}`,
    };
};

export { generateProductItem, generateRequestHeaders };
