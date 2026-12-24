import { escapeAttribute } from 'entities';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import type { Post, PostCategory, SearchPost } from './types';

export async function getPostItems(params: {
    feed?: string;
    search?: string;
    swimlane?: string;
    tab?: string;
    time_range?: string;
    category?: string;
    order?: string;
    author?: string;
    limit?: number;
    offset?: number;
}): Promise<DataItem[]> {
    const baseUrl = 'https://api.voronoiapp.com';
    const categories = await cache.tryGet('voronoiapp:categories', () => ofetch<PostCategory[]>(`${baseUrl}/post-category`));
    if (params.search !== undefined) {
        return getSearchItems(params.search, categories, params.limit ?? 20);
    }
    const url = new URL(`${baseUrl}/post`);
    const finalSearchParams = {
        limit: 20,
        offset: 0,
        ...params,
    };
    if (finalSearchParams.time_range !== undefined) {
        finalSearchParams.time_range = finalSearchParams.time_range.toUpperCase();
        if (TimeRangeParam.options.every((option) => option.value !== finalSearchParams.time_range)) {
            throw new Error(`Invalid time range: ${finalSearchParams.time_range}`);
        }
        // The Voronoi API doesn't support "ALL"
        if (finalSearchParams.time_range === 'ALL') {
            finalSearchParams.time_range = undefined;
        }
    }
    let categoryId: number | undefined;
    if (finalSearchParams.category) {
        const category = categories.find((entry) => entry.title.toLowerCase() === finalSearchParams.category!.toLowerCase());
        if (!category) {
            throw new Error(`Invalid category: ${finalSearchParams.category}`);
        }
        categoryId = category.id;
    }
    delete finalSearchParams.category;
    if (categoryId !== undefined) {
        url.searchParams.set('categoryIds', String(categoryId));
    }
    if (finalSearchParams.tab !== undefined && finalSearchParams.tab !== null) {
        finalSearchParams.tab = finalSearchParams.tab.toUpperCase();
        if (!Object.values(TabMap).includes(finalSearchParams.tab)) {
            throw new Error(`Invalid tab: ${finalSearchParams.tab}`);
        }
    }
    for (const key in finalSearchParams) {
        if (finalSearchParams[key] !== undefined && finalSearchParams[key] !== null) {
            url.searchParams.set(key, finalSearchParams[key]);
        }
    }
    const data = await ofetch<Post[]>(url.href);
    const items: DataItem[] = data.map((post) => {
        const category = categories.find((entry) => entry.id === post.categoryId);
        if (!category) {
            throw new Error(`No public category found for Voronoi post ${post.pid}`);
        }
        return {
            title: post.headline,
            link: `https://www.voronoiapp.com/${category.slug}/${post.link}`,
            pubDate: parseDate(post.published_at),
            description: post.webp_images.map((image) => `<img src="${escapeAttribute(cdnUrl + image)}" />`).join('\n') + '\n' + post.description,
            image: cdnUrl + post.webp_images[0],
            author: post.author.first_name + ' ' + post.author.last_name,
            updated: parseDate(post.updated_at),
            category: [category.title, ...post.tags],
            enclosure_url: `https://cdn.voronoiapp.com/public/${post.dataset}`,
            enclosure_type: 'text/csv',
            enclosure_title: post.dataset,
            upvotes: post.likes,
            comments: post.commented,
        };
    });

    return items;
}
const cdnUrl = 'https://cdn.voronoiapp.com/public/';
async function getSearchItems(keyword: string, categories: PostCategory[], limit: number): Promise<DataItem[]> {
    const posts = await ofetch<SearchPost[]>('https://api.voronoiapp.com/search', {
        query: { size: limit, page: 0, target: 'posts-data', q: keyword },
    });
    return pMap(posts, (post) => getSearchItem(post, categories), { concurrency: 3, stopOnError: false });
}
async function getSearchItem(post: SearchPost, categories: PostCategory[]): Promise<DataItem> {
    const category = categories.find((entry) => entry.id === post.category_id);
    if (!category) {
        throw new Error(`No public category found for Voronoi post ${post.pid}`);
    }
    const link = `https://www.voronoiapp.com/${category.slug}/${post.link}`;
    const detail = await cache.tryGet(`voronoiapp:post:${post.pid}`, () => ofetch<Post>('https://api.voronoiapp.com/post', { query: { pid: post.pid } }));
    return {
        title: post.headline,
        link,
        pubDate: parseDate(detail.published_at),
        updated: parseDate(detail.updated_at),
        description: `${detail.images.map((image) => `<img src="${escapeAttribute(cdnUrl + image)}" />`).join('\n')}\n${post.description}`,
        image: cdnUrl + detail.images[0],
        author: post.author.first_name + ' ' + post.author.last_name,
        category: [category.title, ...detail.tags],
        enclosure_url: detail.dataset ? cdnUrl + detail.dataset : undefined,
        enclosure_type: detail.dataset ? 'text/csv' : undefined,
        enclosure_title: detail.dataset,
        upvotes: detail.likes,
        comments: detail.commented,
    };
}

export const CategoryParam = {
    description: 'The category of the post',
    default: '',
    options: [
        {
            value: '',
            label: 'All categories',
        },
        {
            value: 'Agriculture',
            label: 'Agricultural Data Insights - View data visualizations on agricultural production, farming practices, and the global food supply chain.',
        },
        {
            value: 'Automotive',
            label: 'Automotive Data Insights - Explore a range of automotive data visualizations showcasing trends, innovations, and market dynamics in the automotive industry.',
        },
        {
            value: 'Business',
            label: 'Business Visualization Trends - Discover business visualizations covering market analysis, corporate strategies, and economic impacts across global industries.',
        },
        {
            value: 'Cities',
            label: 'City Data Visualized - Discover data visualizations that highlight urban development, population growth, and infrastructure in cities around the world.',
        },
        {
            value: 'Climate',
            label: 'Climate Data Visualized - Delve into climate change data visualizations that detail weather patterns, environmental impacts, and sustainability efforts worldwide.',
        },
        {
            value: 'Crime',
            label: 'Crime Data Visualized - Analyze crime data and trends across regions, focusing on crime rates, types, and societal impacts through data visualizations.',
        },
        {
            value: 'Current Events',
            label: 'Current Events Visualized - Stay informed with data visualizations that break down the latest news, political developments, and significant global events.',
        },
        {
            value: 'Debt',
            label: 'Debt Data Visualizations - View data visualizations on global debt, national debt trends, and personal finance metrics affecting economies and individuals.',
        },
        {
            value: 'Demographics',
            label: 'Demographic Visual Insights - Explore visual demographics data showcasing population trends, societal changes, and demographic analytics across regions.',
        },
        {
            value: 'Economy',
            label: 'Economic Visualization Insights - View economic visualizations illustrating financial markets, economic policies, and global economic health.',
        },
        {
            value: 'Education',
            label: 'Education Data Insights - Explore education data visualizations showcasing literacy rates, academic performance, and the impact of policies across regions.',
        },
        {
            value: 'Energy',
            label: 'Energy Industry Visual Data - Discover the dynamics of global energy consumption, renewable sources, and energy market trends through vivid visualizations.',
        },
        {
            value: 'Entertainment',
            label: 'Entertainment Industry Data - Explore data visualizations in the entertainment industry, covering everything from box office trends to streaming service analytics.',
        },
        {
            value: 'Food & Beverage',
            label: 'Food & Beverage Insights - Discover visual data on food industry trends, beverage consumption, and the economics of food production and distribution globally.',
        },
        {
            value: 'Future',
            label: 'Innovation in Data - Dive into innovation data visualizations highlighting technology advancements, R&D investments, and patent trends.',
        },
        {
            value: 'General Interest',
            label: "Diverse Data Visualizations - Explore a variety of data visualizations that don't neatly fit into any single category but offer unique insights.",
        },
        {
            value: 'Geopolitics',
            label: 'Geopolitical Data Visualized - Understand global geopolitical shifts and international relations through comprehensive geopolitical data visualizations.',
        },
        {
            value: 'Healthcare',
            label: 'Healthcare Insights Visualized - Analyze healthcare data visualizations spanning disease trends, healthcare services, and public health policies.',
        },
        {
            value: 'History',
            label: 'Historical Data Insights - Explore historical data visualizations that reveal key moments, timelines, and the evolution of societies and economies over time.',
        },
        {
            value: 'Housing',
            label: 'Real Estate Market Insights - Explore real estate market trends, property values, and urban development through targeted data visualizations.',
        },
        {
            value: 'Infographic',
            label: 'Diagrammatic Data Insights - Understand complex data through diagrams that simplify information across various topics and industries.',
        },
        {
            value: 'Investing',
            label: 'Investment Insights - Explore data visualizations on investment trends, stock market insights, and financial strategies to grow your portfolio.',
        },
        {
            value: 'Maps',
            label: 'Cartographic Visual Insights - Discover cartographic visualizations that map everything from socio-economic data to geographical phenomena.',
        },
        {
            value: 'Markets',
            label: 'Market Trends Visualized - Visualize market trends, financial data, and economic forecasts through comprehensive market visualizations.',
        },
        {
            value: 'Migration',
            label: 'Migration Patterns Visualized - Visualize migration patterns, refugee flows, and population shifts across regions through detailed data visualizations.',
        },
        {
            value: 'Military',
            label: 'Military Data Insights - Examine military data visualizations detailing defense budgets, global conflicts, and strategic military alliances.',
        },
        {
            value: 'Money',
            label: 'Financial Data Visualized - Dive into financial visualizations depicting currency trends, investment flows, and banking statistics.',
        },
        {
            value: 'Natural Resources',
            label: 'Natural Resources Data - Explore visualizations of natural resources, detailing extraction, consumption, and conservation data.',
        },
        {
            value: 'Natural World',
            label: 'Nature and Conservation Data - Delve into visualizations of ecological data, wildlife statistics, and conservation efforts around the globe.',
        },
        {
            value: 'People',
            label: 'People Data Visualized - Discover visual data on famous personalities, public figures, and influential people across various industries and their global impact.',
        },
        {
            value: 'Politics',
            label: 'Political Visual Insights - Analyze political trends, election results, and legislative impacts through detailed political visualizations.',
        },
        {
            value: 'Pop Culture',
            label: 'Pop Culture Data Visualized - Explore data visualizations around the influence and trends of pop culture in media, music, fashion, and more.',
        },
        {
            value: 'Public Opinion',
            label: 'Public Opinion Trends - Discover visualizations of public opinion polls, social trends, and cultural shifts across different regions.',
        },
        {
            value: 'Society',
            label: 'Society and Cultural Trends - Discover visual data that explores societal trends, cultural shifts, and social issues impacting communities globally.',
        },
        {
            value: 'Space',
            label: 'Space Exploration Data - Explore the universe with space data visualizations covering planetary science, space missions, and astronomical discoveries.',
        },
        {
            value: 'Sports',
            label: 'Sports Data Insights - Analyze sports data visualizations that showcase performance statistics, team rankings, and sports economics.',
        },
        {
            value: 'Startups',
            label: 'Startup Ecosystem Insights - Examine startup ecosystems, funding rounds, and entrepreneurial success stories through data-driven visualizations.',
        },
        {
            value: 'Sustainability',
            label: 'Sustainability Data Visualized - Explore data visualizations on sustainability efforts, environmental impact, and green innovations across industries.',
        },
        {
            value: 'Technology',
            label: 'Technology Trends Visualized - Dive into technology visualizations highlighting industry trends, tech adoption rates, and innovation impacts.',
        },
        {
            value: 'Trade',
            label: 'Global Trade Insights - Examine global trade data, supply chains, and economic exchanges between countries through interactive visualizations.',
        },
        {
            value: 'Transportation',
            label: 'Transportation Data Trends - Analyze transportation data showing trends in infrastructure, commuting, and mobility innovations across the globe.',
        },
        {
            value: 'Travel',
            label: 'Travel Trends Visualized - Discover travel trends, tourism statistics, and destination analytics through engaging visualizations.',
        },
        {
            value: 'Wealth',
            label: 'Wealth Distribution Insights - Explore wealth distribution, financial health, and economic disparities through detailed visualizations.',
        },
        {
            value: 'Work',
            label: 'Work and Employment Trends - Uncover data visualizations about work trends, labor markets, employment shifts, and the future of work globally.',
        },
    ],
};

export const TimeRangeParam = {
    description: 'Time range between which the posts are popular.',
    default: 'MONTH',
    options: [
        {
            value: 'WEEK',
            label: 'Last 7 days',
        },
        {
            value: 'MONTH',
            label: 'Last 30 days',
        },
        {
            value: 'YEAR',
            label: 'Last 12 months',
        },
        {
            value: 'ALL',
            label: 'All time',
        },
    ],
};

export const TabMap = {
    'most-popular': 'POPULAR',
    'most-discussed': 'DISCUSSED',
    'most-viewed': 'VIEWED',
};

export const TabParam = {
    description: 'The tab to get the popular posts from.',
    default: 'most-popular',
    options: [
        {
            value: 'most-popular',
            label: 'Most Liked',
        },
        {
            value: 'most-discussed',
            label: 'Most Discussed',
        },
        {
            value: 'most-viewed',
            label: 'Most Viewed',
        },
    ],
};

export const CommonRouteProperties: Pick<Route, 'url' | 'categories' | 'maintainers' | 'view'> = {
    url: 'voronoiapp.com',
    categories: ['picture'],
    view: ViewType.Pictures,
    maintainers: ['Cesaryuan'],
};

export const CommonDataProperties:
    | Pick<Data, 'image'>
    | {
          logo: string;
          icon: string;
      } = {
    logo: 'https://about.voronoiapp.com/wp-content/uploads/2023/07/voronoi-icon.png',
    image: 'https://about.voronoiapp.com/wp-content/uploads/2023/07/voronoi-icon.png',
    icon: 'https://about.voronoiapp.com/wp-content/uploads/2023/07/voronoi-icon.png',
};
