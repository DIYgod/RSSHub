interface RichTextMark {
    type?: string;
}

interface ImgixImageFields {
    src?: string;
}

export interface MediaFields {
    altText?: string;
    caption?: string;
    credit?: string;
    imgixImage?: ImgixImageFields;
    image?: {
        fields?: MediaFields;
    };
}

interface StockTickerFields {
    title?: string;
    name?: string;
    shortCode?: string;
}

interface RichTextTarget {
    sys?: {
        type?: string;
        contentType?: {
            sys?: {
                id?: string;
            };
        };
    };
    fields?: MediaFields & StockTickerFields;
}

interface RichTextData {
    uri?: string;
    target?: RichTextTarget;
}

export interface RichTextNode {
    nodeType?: string;
    value?: string;
    marks?: RichTextMark[];
    data?: RichTextData;
    content?: RichTextNode[];
}

interface NewsletterSectionFields {
    title?: string;
    body?: RichTextNode;
    fact?: RichTextNode;
    url?: string;
    monday?: RichTextNode;
    tuesday?: RichTextNode;
    wednesday?: RichTextNode;
    thursday?: RichTextNode;
    friday?: RichTextNode;
}

interface NewsletterSection {
    sys?: {
        id?: string;
        contentType?: {
            sys?: {
                id?: string;
            };
        };
    };
    fields?: NewsletterSectionFields;
}

interface ContentfulSys {
    id?: string;
    createdAt?: string;
    updatedAt?: string;
    contentType?: {
        sys?: {
            id?: string;
        };
    };
}

interface TagLink {
    sys?: {
        id?: string;
    };
}

export interface NewsletterEntry {
    metadata?: {
        tags?: TagLink[];
    };
    sys?: ContentfulSys;
    fields?: {
        title?: string;
        slug?: string;
        publishedAt?: string;
        openingAssetMedia?: {
            fields?: MediaFields;
        };
        openingWordsRichText?: RichTextNode;
        sections?: NewsletterSection[];
    };
}

interface AuthorEntry {
    fields?: {
        name?: string;
    };
}

interface CategoryEntry {
    fields?: {
        title?: string;
        slug?: string;
    };
}

export interface PostEntry {
    metadata?: {
        tags?: TagLink[];
    };
    sys?: ContentfulSys;
    fields?: {
        hed?: string;
        dek?: string;
        slug?: string;
        displayDate?: string;
        authors?: AuthorEntry[];
        primaryCategory?: CategoryEntry;
        vertical?: CategoryEntry;
        bodyContent?: RichTextNode;
        article?: {
            fields?: {
                image?: {
                    fields?: MediaFields;
                };
                assetMedia?: {
                    fields?: MediaFields;
                };
                bodyContentAboveTheFold?: RichTextNode;
                bodyContent?: RichTextNode;
                bodyContentBelowTheFold?: RichTextNode;
            };
        };
    };
}

interface FeedItemWrapper {
    entry?: PostEntry;
}

interface SherwoodPageProps {
    newsletters?: NewsletterEntry[];
    newsletter?: NewsletterEntry;
    mostRecent?: PostEntry[];
    feedResponse?: {
        feedItems?: Array<FeedItemWrapper | PostEntry>;
    };
    post?: PostEntry;
}

export interface SherwoodNextData {
    buildId?: string;
    props?: {
        pageProps?: SherwoodPageProps;
    };
}

export interface SherwoodNextDataPayload {
    pageProps?: SherwoodPageProps;
}

export const getImageSrc = (media: { fields?: MediaFields } | undefined) => {
    const src = media?.fields?.imgixImage?.src;
    return src && new URL(src).href;
};
