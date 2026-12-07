/**
 * 곡 제목·아티스트 문자열 유사도 (0~1).
 *
 * 괄호를 다루는 방식 세 가지로 비교해 가장 높은 값을 쓴다.
 *   괄호를 모두 지움:     "Good Parts (when the quality is bad but I am)" ↔ "Good Parts"
 *   괄호를 모두 남김:     "자각몽 (Lucid Dream)" ↔ "자각몽 Lucid Dream", "태연 (TAEYEON)" ↔ "TAEYEON"
 *   참여 표기만 지움:     "?(물음표)" ↔ "? (물음표) (Feat. 최자, Zion.T)"
 */
export function textSimilarity(a: string, b: string): number {
  return Math.max(...BRACKET_MODES.map((mode) => diceCoefficient(normalize(a, mode), normalize(b, mode))));
}

type BracketMode = 'strip-all' | 'keep-all' | 'strip-credits';
const BRACKET_MODES: readonly BracketMode[] = ['strip-all', 'keep-all', 'strip-credits'];

const ANY_BRACKET = /\(.*?\)|\[.*?\]/g;
/** "(Feat. X)", "[Prod. Y]", "(with Z)" 같은 참여 아티스트 표기 */
const CREDIT_BRACKET = /\((?:feat|ft|prod|with)\b.*?\)|\[(?:feat|ft|prod|with)\b.*?\]/gi;

function normalize(text: string, mode: BracketMode): string {
  let result = text.normalize('NFKC').toLowerCase();
  if (mode === 'strip-all') result = result.replace(ANY_BRACKET, ' ');
  if (mode === 'strip-credits') result = result.replace(CREDIT_BRACKET, ' ');
  return result.replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 글자 2-gram Dice 계수 */
function diceCoefficient(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  // 한 글자짜리는 2-gram이 없다. 포함되더라도 "눈" ↔ "눈이오던날"처럼 길이 차이만큼 낮게 친다.
  if (a.length < 2 || b.length < 2) {
    const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
    return longer.includes(shorter) ? shorter.length / longer.length : 0;
  }

  const remaining = countBigrams(a);
  let shared = 0;
  for (const bigram of bigrams(b)) {
    const count = remaining.get(bigram) ?? 0;
    if (count > 0) {
      shared += 1;
      remaining.set(bigram, count - 1);
    }
  }
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

function* bigrams(text: string): Generator<string> {
  for (let i = 0; i < text.length - 1; i++) yield text.slice(i, i + 2);
}

function countBigrams(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const bigram of bigrams(text)) counts.set(bigram, (counts.get(bigram) ?? 0) + 1);
  return counts;
}
