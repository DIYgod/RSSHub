import { renderToString } from 'hono/jsx/dom/server';

export const renderBenchmarkFigure = (title: string, columns: string[], rows: Array<{ metric: string; values: string[]; change: string }>) =>
    renderToString(
        <figure>
            <figcaption>{title}</figcaption>
            <table>
                <thead>
                    <tr>
                        <th>Benchmark</th>
                        {columns.map((column) => (
                            <th>{column}</th>
                        ))}
                        <th>Change</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr>
                            <td>{row.metric}</td>
                            {row.values.map((value) => (
                                <td>{value}</td>
                            ))}
                            <td>{row.change}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </figure>
    );

export const renderChartLabels = (labels: Array<{ x: number; y: number; anchor: string; text: string }>) =>
    renderToString(
        <g font-size="12" fill="#666666">
            {labels.map((label) => (
                <text x={label.x} y={label.y} text-anchor={label.anchor}>
                    {label.text}
                </text>
            ))}
        </g>
    );
