import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  lookupInContext: vi.fn(),
  premium: true,
  onDevice: false,
}));

vi.mock('@/services/dictionaries/contextDictionary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/dictionaries/contextDictionary')>()),
  lookupInContext: mocks.lookupInContext,
}));
vi.mock('@/utils/access', () => ({
  getAccessToken: async () => 'token',
  isCustomTranslatorAllowed: () => mocks.premium,
}));

vi.mock('@/services/ai/providers/AppleOnDeviceModel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/ai/providers/AppleOnDeviceModel')>()),
  isAppleOnDeviceAvailable: async () => mocks.onDevice,
}));

import { contextProvider } from '@/services/dictionaries/providers/contextProvider';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { DEFAULT_AI_SETTINGS } from '@/services/ai/constants';
import type { SystemSettings } from '@/types/settings';
import type { CustomTranslator } from '@/types/translation';

const llm = (id: string, patch: Partial<CustomTranslator> = {}): CustomTranslator => ({
  id,
  type: 'openai-compatible',
  name: `LLM ${id}`,
  baseUrl: 'https://llm.example.com/v1',
  model: 'gpt-test',
  addedAt: 1,
  updatedAt: 1,
  ...patch,
});

const entry = {
  headword: 'bank',
  pronunciation: '/bæŋk/',
  grammar: 'noun',
  definition: 'the land beside a river',
  explanation: 'The river side, not a money bank.',
  examples: [{ sentence: 'They sat on the bank.', explanation: 'river side' }],
  synonyms: [{ phrase: 'shore', nuance: 'seas and lakes' }],
};

const lookup = (container = document.createElement('div')) =>
  contextProvider.lookup('bank', {
    lang: 'en',
    signal: new AbortController().signal,
    container,
    selection: {
      before: 'We walked along the',
      after: 'until dusk.',
      bookTitle: 'River',
      targetLang: 'fr',
    },
  });

const setTranslators = (translators: CustomTranslator[], contextTranslatorId?: string) => {
  useCustomTranslatorStore.setState({ translators, loaded: true });
  useCustomDictionaryStore.setState((state) => ({
    settings: { ...state.settings, contextTranslatorId },
  }));
};

const setAISettings = (patch: Partial<typeof DEFAULT_AI_SETTINGS>) =>
  useSettingsStore.setState({
    settings: { aiSettings: { ...DEFAULT_AI_SETTINGS, ...patch } } as SystemSettings,
  });

describe('context dictionary provider', () => {
  beforeEach(() => {
    mocks.lookupInContext.mockReset();
    mocks.premium = true;
    mocks.onDevice = false;
    setAISettings({});
  });

  describe('on a device with Apple Intelligence', () => {
    const claude = {
      enabled: true,
      provider: 'anthropic' as const,
      anthropicApiKey: 'sk-ant-test',
    };

    beforeEach(() => {
      mocks.onDevice = true;
    });

    it('asks the on-device model first, even with Claude configured', async () => {
      setTranslators([]);
      setAISettings(claude);
      mocks.lookupInContext.mockResolvedValue(entry);

      const outcome = await lookup();

      expect(outcome).toEqual({ ok: true, headword: 'bank', sourceLabel: 'Apple Intelligence' });
      expect(mocks.lookupInContext).toHaveBeenCalledTimes(1);
      expect(mocks.lookupInContext.mock.calls[0]![0].id).toBe('apple-on-device');
    });

    it('falls back to Claude when the on-device model fails', async () => {
      setTranslators([]);
      setAISettings(claude);
      mocks.lookupInContext
        .mockRejectedValueOnce(new Error('The AI provider returned an invalid reply.'))
        .mockResolvedValueOnce(entry);
      const container = document.createElement('div');

      const outcome = await lookup(container);

      expect(outcome).toEqual({ ok: true, headword: 'bank', sourceLabel: 'Claude' });
      expect(mocks.lookupInContext.mock.calls.map(([s]) => s.id)).toEqual([
        'apple-on-device',
        'anthropic',
      ]);
      expect(container.textContent).not.toContain('invalid reply');
    });

    it('works without Claude or premium', async () => {
      mocks.premium = false;
      setTranslators([]);
      mocks.lookupInContext.mockResolvedValue(entry);
      expect(await lookup()).toMatchObject({ ok: true, sourceLabel: 'Apple Intelligence' });
    });

    it('shows the error when the on-device model fails and nothing else can answer', async () => {
      mocks.premium = false;
      setTranslators([]);
      mocks.lookupInContext.mockRejectedValue(new Error('guardrailViolation'));
      const container = document.createElement('div');
      await lookup(container);
      expect(container.textContent).toContain('guardrailViolation');
    });

    it('skips the on-device model when the user turned it off', async () => {
      setTranslators([]);
      setAISettings({ ...claude, onDeviceModel: false });
      mocks.lookupInContext.mockResolvedValue(entry);
      await lookup();
      expect(mocks.lookupInContext.mock.calls[0]![0].id).toBe('anthropic');
    });
  });

  it('asks Claude when it is the configured AI provider, even without premium', async () => {
    mocks.premium = false;
    setTranslators([]);
    setAISettings({ enabled: true, provider: 'anthropic', anthropicApiKey: 'sk-ant-test' });
    mocks.lookupInContext.mockResolvedValue(entry);

    const outcome = await lookup();

    expect(outcome).toEqual({ ok: true, headword: 'bank', sourceLabel: 'Claude' });
    const [source] = mocks.lookupInContext.mock.calls[0]!;
    expect(source.id).toBe('anthropic');
    expect(source.providerOptions).toEqual({ anthropic: { effort: 'low' } });
  });

  it('ignores Claude while the AI assistant is turned off', async () => {
    setTranslators([llm('a')]);
    setAISettings({ enabled: false, provider: 'anthropic', anthropicApiKey: 'sk-ant-test' });
    mocks.lookupInContext.mockResolvedValue(entry);
    await lookup();
    expect(mocks.lookupInContext.mock.calls[0]![0].id).toBe('a');
  });

  it('is unsupported without an OpenAI-compatible translator', async () => {
    setTranslators([{ ...llm('deepl'), type: 'deepl' }, llm('off', { disabled: true })]);
    expect(await lookup()).toEqual({ ok: false, reason: 'unsupported' });
    expect(mocks.lookupInContext).not.toHaveBeenCalled();
  });

  it('is unsupported without premium', async () => {
    mocks.premium = false;
    setTranslators([llm('a')]);
    expect(await lookup()).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('asks the chosen translator with the selection context and renders the entry', async () => {
    setTranslators([llm('a'), llm('b')], 'b');
    mocks.lookupInContext.mockResolvedValue(entry);
    const container = document.createElement('div');

    const outcome = await lookup(container);

    expect(outcome).toEqual({ ok: true, headword: 'bank', sourceLabel: 'LLM b' });
    const [translator, input] = mocks.lookupInContext.mock.calls[0]!;
    expect(translator.id).toBe('b');
    expect(input).toMatchObject({
      text: 'bank',
      before: 'We walked along the',
      after: 'until dusk.',
      sourceLang: 'en',
      targetLang: 'fr',
      bookTitle: 'River',
    });
    expect(container.querySelector('h1')?.textContent).toBe('bank');
    expect(container.textContent).toContain('/bæŋk/');
    expect(container.textContent).toContain('the land beside a river');
    expect(container.textContent).toContain('They sat on the bank.');
    expect(container.textContent).toContain('shore');
  });

  it('falls back to the first translator when the chosen one is gone', async () => {
    setTranslators([llm('a')], 'deleted');
    mocks.lookupInContext.mockResolvedValue(entry);
    await lookup();
    expect(mocks.lookupInContext.mock.calls[0]![0].id).toBe('a');
  });

  it('shows why the lookup failed instead of hiding the card', async () => {
    setTranslators([llm('a')]);
    mocks.lookupInContext.mockRejectedValue(new Error('Unauthorized'));
    const container = document.createElement('div');

    const outcome = await lookup(container);

    expect(outcome.ok).toBe(true);
    expect(container.textContent).toContain('Unauthorized');
  });

  it('does not render an entry for a lookup cancelled while it was pending', async () => {
    setTranslators([llm('a')]);
    const controller = new AbortController();
    mocks.lookupInContext.mockImplementation(async () => {
      controller.abort();
      return entry;
    });
    const container = document.createElement('div');

    const outcome = await contextProvider.lookup('bank', {
      signal: controller.signal,
      container,
    });

    expect(outcome.ok).toBe(false);
    expect(container.childElementCount).toBe(0);
  });
});
