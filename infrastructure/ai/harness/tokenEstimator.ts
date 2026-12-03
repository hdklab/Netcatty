import type { ModelMessage } from 'ai';
import type { TokenEstimatorKind } from './types';

const CHARS_PER_TOKEN_FALLBACK = 4;
export const FULL_IMAGE_VISION_TOKENS = 1_200;
export const CROPPED_IMAGE_VISION_TOKENS = 600;

/**
 * Characters a tokenizer renders as (about) one token each. Dividing their count
 * by 4 undercounts CJK text roughly 4x, which made a Chinese prompt look a
 * quarter of its real size to the context budget and the usage readout.
 */
const CJK_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x2e80, 0x2eff], // CJK radicals
  [0x3000, 0x303f], // CJK symbols and punctuation
  [0x3040, 0x30ff], // hiragana + katakana
  [0x3400, 0x4dbf], // CJK unified ideographs extension A
  [0x4e00, 0x9fff], // CJK unified ideographs
  [0xac00, 0xd7af], // hangul syllables
  [0xf900, 0xfaff], // CJK compatibility ideographs
  [0xfe30, 0xfe4f], // CJK compatibility forms
  [0xff00, 0xffef], // halfwidth and fullwidth forms
];

interface CharCounts {
  /** Code points counted as one token each. */
  cjk: number;
  /** Everything else: estimated as a divisor of the character count. */
  other: number;
}

interface ContentUnits {
  chars: CharCounts;
  visionTokens: number;
}

const EMPTY_COUNTS: CharCounts = { cjk: 0, other: 0 };

function isCjkCodePoint(codePoint: number): boolean {
  return CJK_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end);
}

function countStringChars(value: string): CharCounts {
  let cjk = 0;
  let other = 0;
  // for..of walks code points, so surrogate pairs count once.
  for (const char of value) {
    if (isCjkCodePoint(char.codePointAt(0) as number)) cjk += 1;
    else other += 1;
  }
  return { cjk, other };
}

function sumChars(left: CharCounts, right: CharCounts): CharCounts {
  return { cjk: left.cjk + right.cjk, other: left.other + right.other };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isImageContentPart(part: Record<string, unknown>): boolean {
  if (part.type === 'image') return true;
  if (part.type === 'file') {
    const mediaType = typeof part.mediaType === 'string' ? part.mediaType.toLowerCase() : '';
    return mediaType.startsWith('image/');
  }
  return false;
}

function textHintIndicatesCrop(text: string): boolean {
  return /"crop"\s*:|\bcrop=/.test(text);
}

function collectSiblingText(parts: readonly unknown[]): string {
  let combined = '';
  for (const part of parts) {
    if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') {
      combined += `${part.text}\n`;
    }
  }
  return combined;
}

function estimateImagePartTokens(
  part: Record<string, unknown>,
  siblingTextHint?: string,
): number {
  if (siblingTextHint && textHintIndicatesCrop(siblingTextHint)) {
    return CROPPED_IMAGE_VISION_TOKENS;
  }
  const filename = typeof part.filename === 'string' ? part.filename.toLowerCase() : '';
  if (filename.includes('snip') || filename.includes('crop')) {
    return CROPPED_IMAGE_VISION_TOKENS;
  }
  return FULL_IMAGE_VISION_TOKENS;
}

function textUnits(chars: CharCounts): ContentUnits {
  return { chars, visionTokens: 0 };
}

function estimateUnits(value: unknown, siblingTextHint?: string): ContentUnits {
  if (value == null) return textUnits(EMPTY_COUNTS);
  if (typeof value === 'string') return textUnits(countStringChars(value));
  if (Array.isArray(value)) {
    const arrayTextHint = collectSiblingText(value) || siblingTextHint;
    let chars = EMPTY_COUNTS;
    let visionTokens = 0;
    for (const item of value) {
      const units = estimateUnits(item, arrayTextHint);
      chars = sumChars(chars, units.chars);
      visionTokens += units.visionTokens;
    }
    return { chars, visionTokens };
  }
  if (isRecord(value)) {
    if (isImageContentPart(value)) {
      return {
        chars: EMPTY_COUNTS,
        visionTokens: estimateImagePartTokens(value, siblingTextHint),
      };
    }
    if (value.type === 'tool-result' && isRecord(value.output) && value.output.type === 'content' && Array.isArray(value.output.value)) {
      const metaOverhead = estimateUnits({
        type: value.type,
        toolCallId: value.toolCallId,
        toolName: value.toolName,
      });
      const contentUnits = estimateUnits(value.output.value);
      return {
        chars: sumChars(metaOverhead.chars, contentUnits.chars),
        visionTokens: metaOverhead.visionTokens + contentUnits.visionTokens,
      };
    }
    try {
      return textUnits(countStringChars(JSON.stringify(value)));
    } catch {
      return textUnits(countStringChars(String(value)));
    }
  }
  return textUnits(countStringChars(String(value)));
}

export function resolveEstimatorKind(providerId?: string | null): TokenEstimatorKind {
  const id = (providerId ?? '').toLowerCase();
  if (id.includes('openai') || id.includes('gpt')) return 'openai-heuristic';
  if (id.includes('anthropic') || id.includes('claude')) return 'anthropic-heuristic';
  if (id.includes('google') || id.includes('gemini')) return 'google-heuristic';
  return 'cjk-aware';
}

/**
 * Characters per token for the non-CJK part of a payload. CJK characters are
 * never divided: they count as one token each, whatever the provider.
 */
function divisorFor(kind: TokenEstimatorKind): number {
  switch (kind) {
    case 'openai-heuristic':
      return 3.5;
    case 'anthropic-heuristic':
      return 3.2;
    case 'google-heuristic':
      return 3.8;
    default:
      return CHARS_PER_TOKEN_FALLBACK;
  }
}

function applyHeuristicMultiplier(counts: CharCounts, kind: TokenEstimatorKind): number {
  return counts.cjk + Math.ceil(counts.other / divisorFor(kind));
}

export function estimateTextTokens(text: string, providerId?: string | null): number {
  return applyHeuristicMultiplier(countStringChars(text), resolveEstimatorKind(providerId));
}

export function estimateUnknownTokens(value: unknown, providerId?: string | null): number {
  const kind = resolveEstimatorKind(providerId);
  const units = estimateUnits(value);
  return applyHeuristicMultiplier(units.chars, kind) + units.visionTokens;
}

export interface EstimateModelMessagesTokensInput {
  messages: ModelMessage[];
  providerId?: string | null;
}

export interface EstimateModelMessagesTokensResult {
  tokens: number;
  estimatorKind: TokenEstimatorKind;
}

export function estimateModelMessagesTokensWithKind(
  input: EstimateModelMessagesTokensInput,
): EstimateModelMessagesTokensResult {
  const estimatorKind = resolveEstimatorKind(input.providerId);
  let chars = EMPTY_COUNTS;
  let visionTokens = 0;
  for (const message of input.messages) {
    const roleUnits = estimateUnits(message.role);
    const contentUnits = estimateUnits(message.content);
    chars = sumChars(chars, sumChars(roleUnits.chars, contentUnits.chars));
    visionTokens += roleUnits.visionTokens + contentUnits.visionTokens;
  }
  return {
    tokens: applyHeuristicMultiplier(chars, estimatorKind) + visionTokens,
    estimatorKind,
  };
}

export function estimateModelMessagesTokens(
  messages: ModelMessage[],
  providerId?: string | null,
): number {
  return estimateModelMessagesTokensWithKind({ messages, providerId }).tokens;
}
