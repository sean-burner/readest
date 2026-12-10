import { describe, it, expect, vi, beforeEach } from 'vitest';

const bridge = vi.hoisted(() => ({
  generateOnDeviceLLM: vi.fn(),
  getOnDeviceLLMStatus: vi.fn(),
}));
vi.mock('@/utils/bridge', () => bridge);

import { generateText, streamText } from 'ai';
import { createAppleOnDeviceModel } from '@/services/ai/providers/AppleOnDeviceModel';

describe('Apple on-device model', () => {
  beforeEach(() => {
    bridge.generateOnDeviceLLM.mockReset();
    bridge.generateOnDeviceLLM.mockResolvedValue({ text: '{"definition":"river side"}' });
  });

  it('sends the system prompt as instructions and the user text as the prompt', async () => {
    const { text } = await generateText({
      model: createAppleOnDeviceModel(),
      system: 'You are a dictionary.',
      prompt: 'bank',
      temperature: 0.3,
      maxOutputTokens: 500,
    });

    expect(text).toBe('{"definition":"river side"}');
    expect(bridge.generateOnDeviceLLM).toHaveBeenCalledWith({
      instructions: 'You are a dictionary.',
      prompt: 'bank',
      temperature: 0.3,
      maxTokens: 500,
    });
  });

  it('labels the turns of a multi-turn prompt', async () => {
    await generateText({
      model: createAppleOnDeviceModel(),
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello' },
        { role: 'user', content: 'Recap' },
      ],
    });
    expect(bridge.generateOnDeviceLLM.mock.calls[0]![0]).toMatchObject({
      instructions: undefined,
      prompt: 'user: Hi\n\nassistant: Hello\n\nuser: Recap',
    });
  });

  it('streams the reply as one chunk', async () => {
    const result = streamText({ model: createAppleOnDeviceModel(), prompt: 'bank' });
    expect(await result.text).toBe('{"definition":"river side"}');
  });

  it('passes native failures on, so callers can fall back', async () => {
    bridge.generateOnDeviceLLM.mockRejectedValue(new Error('On-device model failed: guardrail'));
    await expect(
      generateText({ model: createAppleOnDeviceModel(), prompt: 'bank', maxRetries: 0 }),
    ).rejects.toThrow('guardrail');
  });

  it('stops waiting when aborted', async () => {
    bridge.generateOnDeviceLLM.mockReturnValue(new Promise(() => {}));
    const controller = new AbortController();
    const pending = generateText({
      model: createAppleOnDeviceModel(),
      prompt: 'bank',
      abortSignal: controller.signal,
      maxRetries: 0,
    });
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});
