import type { Handler } from 'hono';

import { config } from '@/config';
import { hasValidAccessCredential } from '@/utils/weibo-oauth';
import Index from '@/views/index';

const handler: Handler = (ctx) => {
    ctx.header('Cache-Control', 'no-cache');

    const debugQuery = ctx.req.query('debug');
    // full request paths are only shown with the configured debug secret or a valid access key
    const hasDebugSecret = !!config.debugInfo && config.debugInfo !== 'true' && config.debugInfo !== 'false' && config.debugInfo === debugQuery;
    const showPaths = hasDebugSecret || (!!config.accessKey && hasValidAccessCredential(ctx));

    return ctx.html(<Index debugQuery={debugQuery} showPaths={showPaths} />);
};

export default handler;
