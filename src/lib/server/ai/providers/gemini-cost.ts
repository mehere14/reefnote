export type GeminiUsage = {
 promptTokenCount?: number;
 cachedContentTokenCount?: number;
 candidatesTokenCount?: number;
 thoughtsTokenCount?: number;
 toolUsePromptTokenCount?: number;
 totalTokenCount?: number;
};

type Rates = { input: number; cachedInput: number; output: number };

// Standard paid USD per million tokens for text generation with text/image input.
// https://aistudio.google.com/docs/pricing
const gemini4Rates = new Map<string, Rates>([
 ['gemini-4-neon', {input: 3, cachedInput: 0.15, output: 15}],
 ['gemini-4-hydrogen', {input: 1.5, cachedInput: 0.075, output: 7.5}],
]);

const december2026 = Date.UTC(2026, 11, 1);
const january2027 = Date.UTC(2027, 0, 1);

function standardRates(model: string, startedAt: number, promptTokens: number): Rates | undefined {
 if (model === 'gemini-4-argon' || model === 'gemini-4-carbon') {
  return startedAt < december2026
   ? {input: 2, cachedInput: 0.1, output: 10}
   : {input: 4, cachedInput: 0.2, output: 20};
 }
 if (model === 'gemini-3.8-flash' ||
   (startedAt >= december2026 && (model === 'gemini-2.5-flash' || model === 'gemini-2.5-pro'))) {
  return startedAt < january2027
   ? {input: 0.75, cachedInput: 0.075, output: 3.75}
   : {input: 1.5, cachedInput: 0.15, output: 7.5};
 }
 if (model === 'gemini-3-flash-preview') return {input: 0.5, cachedInput: 0.05, output: 3};
 if (model === 'gemini-3.1-pro-preview') {
  return promptTokens > 200_000
   ? {input: 4, cachedInput: 0.4, output: 18}
   : {input: 2, cachedInput: 0.2, output: 12};
 }
 if (model === 'gemini-2.5-flash') return {input: 0.3, cachedInput: 0.03, output: 2.5};
 if (model === 'gemini-2.5-pro') {
  return promptTokens > 200_000
   ? {input: 2.5, cachedInput: 0.25, output: 15}
   : {input: 1.25, cachedInput: 0.125, output: 10};
 }
 return gemini4Rates.get(model);
}

export function estimateGeminiCost(model: string, startedAt: number, usage: GeminiUsage) {
 const prompt = usage.promptTokenCount;
 const cached = usage.cachedContentTokenCount ?? 0;
 const toolInput = usage.toolUsePromptTokenCount ?? 0;
 if (prompt == null || !Number.isSafeInteger(prompt) || !Number.isSafeInteger(cached) ||
   cached < 0 || cached > prompt || toolInput !== 0) return;

 const output = usage.totalTokenCount != null
  ? usage.totalTokenCount - prompt
  : (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
 if (!Number.isSafeInteger(output) || output < 0 ||
   (usage.totalTokenCount == null && usage.candidatesTokenCount == null && usage.thoughtsTokenCount == null)) return;

 const rates = standardRates(model.replace(/^models\//, ''), startedAt, prompt);
 if (!rates) return;
 return {
  inputUsd: ((prompt - cached) * rates.input + cached * rates.cachedInput) / 1_000_000,
  outputUsd: output * rates.output / 1_000_000,
 };
}
