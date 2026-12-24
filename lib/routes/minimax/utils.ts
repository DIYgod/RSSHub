import InvalidParameterError from '@/errors/types/invalid-parameter';

export const getSite = (lang = 'en') => {
    switch (lang.toLowerCase()) {
        case 'en':
        case 'en-us':
            return { baseUrl: 'https://www.minimax.io', language: 'en' } as const;
        case 'zh':
        case 'zh-cn':
            return { baseUrl: 'https://www.minimax.cn', language: 'zh-CN' } as const;
        default:
            throw new InvalidParameterError(`Unsupported language parameter "${lang}". Expected "en" or "zh-CN".`);
    }
};

export const LANG_PARAM_EN = {
    description: 'Site language edition (`en` for `minimax.io`, `zh-CN` for `minimax.cn`).',
    default: 'en',
    options: [
        { value: 'en', label: 'English (minimax.io)' },
        { value: 'zh-CN', label: '中文 (minimax.cn)' },
    ],
};

export const LANG_PARAM_ZH = {
    description: '站点语言版本（默认 `en` 对应英文站 `minimax.io`，`zh-CN` 对应中文站 `minimax.cn`）。',
    default: 'en',
    options: [
        { value: 'en', label: 'English (minimax.io)' },
        { value: 'zh-CN', label: '中文 (minimax.cn)' },
    ],
};
