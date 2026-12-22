type CookieRecord = {
    domain: string;
    name: string;
    value: string;
    includeSubdomains: boolean;
    path: string;
    secure: boolean;
    expires: string;
};

let jar = '';

const parseCookieJar = (value: string): CookieRecord[] =>
    value
        .split(/\r?\n/)
        .filter((line) => line && !line.startsWith('#') && line.split('\t').length >= 7)
        .map((line) => {
            const [domain, includeSubdomains, path, secure, expires, name, ...rest] = line.split('\t');
            return {
                domain: domain.toLowerCase().replace(/^#HttpOnly_/, ''),
                name,
                value: rest.join('\t'),
                includeSubdomains: includeSubdomains === 'TRUE',
                path,
                secure: secure === 'TRUE',
                expires,
            };
        })
        .filter((cookie) => cookie.domain && cookie.name);

const setCookieJar = (value: string) => {
    const records = parseCookieJar(value);
    if (!records.length && value.trim()) {
        throw new Error('Cookie jar must use Netscape cookie-jar format');
    }
    jar = value;
};

const getCookieJar = () => jar;

const getCookieHeader = (hostname: string) => {
    const host = hostname.toLowerCase();
    const cookies = parseCookieJar(jar).filter((cookie) => {
        const domain = cookie.domain.startsWith('.') ? cookie.domain : `.${cookie.domain}`;
        return cookie.domain === host || (cookie.includeSubdomains && host.endsWith(domain));
    });
    return cookies.length ? cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ') : undefined;
};

export { getCookieHeader, getCookieJar, setCookieJar };
