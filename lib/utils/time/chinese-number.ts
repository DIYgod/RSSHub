const CN_DIGITS = new Map([
    ['一', 1],
    ['二', 2],
    ['两', 2],
    ['三', 3],
    ['四', 4],
    ['五', 5],
    ['六', 6],
    ['七', 7],
    ['八', 8],
    ['九', 9],
]);

/** Matches one Chinese numeral from 1 to 99, e.g., `两`, `十二` or `二十五`. */
export const CN_NUMBER_PATTERN = '[一二三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九]';

// The digit of a weekday is not the tens of the number after it: `周二十点` is Tuesday 10:00.
// A digit can be Arabic already, as in `3十` from `几十`.
const REGEX_TENS = /((?<!周|星期)[一二三四五六七八九\d])?十([一二三四五六七八九\d])?/g;
const REGEX_DIGIT = /[一二两三四五六七八九]/g;

const toDigit = (char: string): number => CN_DIGITS.get(char) ?? Number(char);

/**
 * Replaces the Chinese numerals in a text, from 1 to 99, with Arabic numerals.
 *
 * @param text - The text, e.g., `二十五分钟前`.
 * @returns The text with Arabic numerals, e.g., `25分钟前`.
 */
export const replaceChineseNumbers = (text: string): string => text.replaceAll(REGEX_TENS, (_, tens = '1', ones = '0') => String(toDigit(tens) * 10 + toDigit(ones))).replaceAll(REGEX_DIGIT, (char) => String(toDigit(char)));
