import { renderToString } from 'hono/jsx/dom/server';

interface DescriptionProps {
    image?: string;
    surveyName: string;
    summary?: string;
    startedAt?: string;
    endedAt?: string;
    resultsUrl: string;
}

const Description = ({ image, surveyName, summary, startedAt, endedAt, resultsUrl }: DescriptionProps) => (
    <>
        {image ? <img src={image} alt={surveyName} /> : null}
        {summary ? <p>{summary}</p> : null}
        {startedAt && endedAt ? (
            <p>
                The survey ran from {startedAt} to {endedAt}.
            </p>
        ) : null}
        <p>
            <a href={resultsUrl}>View the results</a>
        </p>
    </>
);

export const renderDescription = (props: DescriptionProps) => renderToString(<Description {...props} />);
