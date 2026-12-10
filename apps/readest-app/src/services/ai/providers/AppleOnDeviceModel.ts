import type { LanguageModel } from 'ai';
import { isTauriAppPlatform } from '@/services/environment';
import { getOSPlatform } from '@/utils/misc';
import { generateOnDeviceLLM, getOnDeviceLLMStatus } from '@/utils/bridge';
import type { AISettings } from '../types';
import { aiLogger } from '../logger';

type LanguageModelV3 = Extract<LanguageModel, { specificationVersion: 'v3' }>;
type CallOptions = Parameters<LanguageModelV3['doGenerate']>[0];
type GenerateResult = Awaited<ReturnType<LanguageModelV3['doGenerate']>>;

/**
 * Apple's on-device model holds 4,096 tokens for instructions, prompt and reply
 * together, so callers keep requests well under this many characters.
 */
export const APPLE_ON_DEVICE_MAX_INPUT_CHARS = 6_000;

let statusPromise: Promise<boolean> | null = null;

/**
 * Whether Apple's on-device model can answer: iOS 26+ on a device with Apple
 * Intelligence turned on and its model downloaded. Checked once per launch.
 */
export const isAppleOnDeviceAvailable = (): Promise<boolean> => {
  if (!isTauriAppPlatform() || getOSPlatform() !== 'ios') return Promise.resolve(false);
  statusPromise ??= getOnDeviceLLMStatus()
    .then(({ available, reason }) => {
      if (!available) aiLogger.provider.error('apple-on-device', `unavailable: ${reason}`);
      // modelNotReady can change while the app runs, so ask again next time.
      if (!available && reason?.includes('modelNotReady')) statusPromise = null;
      return available;
    })
    .catch(() => false);
  return statusPromise;
};

/** Whether the user lets lookups use the on-device model (on by default). */
export const isOnDeviceModelEnabled = (settings?: AISettings) => settings?.onDeviceModel ?? true;

/** Splits an AI SDK prompt into the on-device model's instructions and prompt. */
export const flattenPrompt = (prompt: CallOptions['prompt']) => {
  const instructions: string[] = [];
  const turns: { role: string; text: string }[] = [];
  for (const message of prompt) {
    if (message.role === 'system') {
      instructions.push(message.content);
      continue;
    }
    const text = message.content
      .map((part) => (part.type === 'text' ? part.text : ''))
      .filter(Boolean)
      .join('\n');
    if (text) turns.push({ role: message.role, text });
  }
  const single = turns.length === 1;
  return {
    instructions: instructions.join('\n\n'),
    prompt: turns.map((t) => (single ? t.text : `${t.role}: ${t.text}`)).join('\n\n'),
  };
};

const finished = (text: string): GenerateResult => ({
  content: [{ type: 'text', text }],
  finishReason: { unified: 'stop', raw: undefined },
  usage: {
    inputTokens: {
      total: undefined,
      noCache: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: { total: undefined, text: undefined, reasoning: undefined },
  },
  warnings: [],
});

const generate = async (options: CallOptions): Promise<GenerateResult> => {
  options.abortSignal?.throwIfAborted();
  const { instructions, prompt } = flattenPrompt(options.prompt);
  // The native call can't be cancelled; an abort just stops waiting for it.
  const request = generateOnDeviceLLM({
    instructions: instructions || undefined,
    prompt,
    temperature: options.temperature,
    maxTokens: options.maxOutputTokens,
  });
  const aborted = new Promise<never>((_, reject) => {
    options.abortSignal?.addEventListener('abort', () => reject(options.abortSignal?.reason), {
      once: true,
    });
  });
  const { text } = await Promise.race([request, aborted]);
  return finished(text);
};

/**
 * Apple's on-device model as an AI SDK language model, so `generateText`
 * works with it like with Claude. It answers in one piece: streaming callers
 * get the whole reply as a single chunk.
 */
export const createAppleOnDeviceModel = (): LanguageModelV3 => ({
  specificationVersion: 'v3',
  provider: 'apple',
  modelId: 'apple-on-device',
  supportedUrls: {},
  doGenerate: generate,
  async doStream(options) {
    const result = await generate(options);
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] });
        controller.enqueue({ type: 'text-start', id: '0' });
        controller.enqueue({ type: 'text-delta', id: '0', delta: text });
        controller.enqueue({ type: 'text-end', id: '0' });
        controller.enqueue({
          type: 'finish',
          finishReason: result.finishReason,
          usage: result.usage,
        });
        controller.close();
      },
    });
    return { stream };
  },
});
