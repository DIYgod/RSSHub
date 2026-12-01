import { renderToString } from 'hono/jsx/dom/server';

export const renderReviewScore = (score: string) => renderToString(<p>Score: {score}/5</p>);
