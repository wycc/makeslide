/**
 * Slide images on the account's ChatGPT plan (Plus/Pro…), through the same sign-in the `chatgpt`
 * LLM provider uses (chatgptOAuth.ts).
 *
 * The sign-in does not authorize the Images API. What it does authorize is the Codex Responses
 * endpoint, and that endpoint runs the hosted `image_generation` tool — the one Codex's own
 * image skill uses. So one image is one Responses request: a chat model (the account's ChatGPT LLM
 * model) with `tool_choice` forcing a single image_generation call, and the picture comes back as
 * the base64 `result` of that call. Verified against a real Plus account on 2026-12-17: generate,
 * edit with reference images and the size / quality parameters all work; one image takes ~20–30 s.
 *
 * The tool does take `input_image_mask`, but on a real account it answered a masked edit with a
 * PNG whose unmasked area was *transparent* (and the masked subject redrawn anyway). The inpaint
 * route stores the result as it comes, so that area would turn black in the JPEG. So the mask
 * travels as one more input image plus MASK_HINT, exactly as on Gemini and OpenRouter.
 * The size is a request, not a promise: `1536x1024` came back 1672x941. Callers already fit
 * whatever arrives (Gemini does the same), so nothing downstream depends on exact pixels.
 *
 * Plan quota, not money: an account's own subscription, so it is never metered against the shared
 * weekly quota, and a spent plan (429 usage_limit) is an ordinary failure that image failover
 * moves past.
 */
import type { ImagesResponse } from 'openai/resources/images';
import sharp from 'sharp';
import { logger } from '../logger';
import { describeCodexError, postCodexResponses, readSseEvents } from './chatgptCodex';
import {
  MASK_HINT,
  timeoutSignal,
  uploadableToDataUrl,
  uploadablesOf,
  type ImageApiClient,
  type ImageRequestOptions,
} from './imageAdapters';

/** The sizes the image_generation tool takes; anything else is mapped to the closest aspect. */
const TOOL_SIZES = ['1024x1024', '1536x1024', '1024x1536'] as const;
const TOOL_QUALITIES = new Set(['low', 'medium', 'high', 'auto']);

/**
 * The driving chat model only relays the request. Left to itself it rewrites the prompt
 * ("revised_prompt"), and the slide prompts here are tuned word by word — so tell it not to.
 */
export const CHATGPT_IMAGE_INSTRUCTIONS =
  'You generate images. Call the image_generation tool exactly once. Pass the user\'s text to the tool as the prompt verbatim: do not reword, shorten, translate or add to it. Do not reply with text.';

/** OpenAI-style size → the image_generation tool's size; undefined (tool default) for `auto` or none. */
export function chatGptToolSize(size: string | null | undefined): string | undefined {
  const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec((size ?? '').trim());
  if (!m) return undefined;
  const target = Math.log(Number(m[1]) / Number(m[2]));
  if (!Number.isFinite(target)) return undefined;
  let best: string = TOOL_SIZES[0];
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const s of TOOL_SIZES) {
    const [w, h] = s.split('x').map(Number) as [number, number];
    const diff = Math.abs(Math.log(w / h) - target);
    if (diff < bestDiff) { best = s; bestDiff = diff; }
  }
  return best;
}

export interface ChatGptImageRequest {
  model: string;
  prompt: string;
  inputDataUrls: string[];
  size?: string | null;
  quality?: string | null;
}

/** The Responses request body for one image. */
export function chatGptImageRequestBody(req: ChatGptImageRequest): Record<string, unknown> {
  const size = chatGptToolSize(req.size);
  const quality = req.quality && TOOL_QUALITIES.has(req.quality) ? req.quality : undefined;
  return {
    model: req.model,
    instructions: CHATGPT_IMAGE_INSTRUCTIONS,
    input: [{
      type: 'message',
      role: 'user',
      content: [
        ...req.inputDataUrls.map((url) => ({ type: 'input_image', image_url: url })),
        { type: 'input_text', text: req.prompt },
      ],
    }],
    tools: [{
      type: 'image_generation',
      output_format: 'png',
      background: 'opaque',
      ...(size ? { size } : {}),
      ...(quality ? { quality } : {}),
    }],
    tool_choice: { type: 'image_generation' },
    stream: true,
    store: false,
  };
}

/**
 * The image with any transparency filled in: laid over the first input image (an edit — so
 * whatever the tool left transparent shows the original there) or over white.
 *
 * `background: 'opaque'` is asked for, but a real masked edit of a 1536x1024 slide still came
 * back with fully transparent 64 px bands top and bottom (16:9 content padded to 3:2). The
 * callers store results as JPEG, which turns transparency black — black bars across the slide.
 */
export async function flattenTransparency(b64: string, underlayDataUrl?: string): Promise<string> {
  const input = Buffer.from(b64, 'base64');
  const image = sharp(input);
  const meta = await image.metadata();
  if (!meta.hasAlpha || !meta.width || !meta.height) return b64;
  if ((await image.stats()).isOpaque) return b64;
  const underlayBytes = underlayDataUrl ? /^data:[^,]*;base64,(.*)$/s.exec(underlayDataUrl)?.[1] : undefined;
  const base = underlayBytes
    ? sharp(Buffer.from(underlayBytes, 'base64')).resize(meta.width, meta.height, { fit: 'fill' }).removeAlpha()
    : sharp({ create: { width: meta.width, height: meta.height, channels: 3, background: { r: 255, g: 255, b: 255 } } });
  const out = await base.composite([{ input }]).png().toBuffer();
  return out.toString('base64');
}

type ChatGptImageError = Error & { status?: number; code?: string | null };

function imageError(message: string, status?: number, code?: string | null): ChatGptImageError {
  return Object.assign(new Error(message), { ...(status ? { status } : {}), code: code ?? null });
}

export function chatGptImageClient(opts: { accountId: string; timeoutMs: number }): ImageApiClient {
  const call = async (req: ChatGptImageRequest, options: ImageRequestOptions | undefined): Promise<ImagesResponse> => {
    // A floor, as for the local Qwen service: callers size their timeouts for the Images API, and
    // here a chat model runs before the picture is drawn.
    const timeout = Math.max(options?.timeout ?? 0, opts.timeoutMs);
    const signal = timeoutSignal({ ...options, timeout }, timeout);
    const startedAt = Date.now();
    const resp = await postCodexResponses(opts.accountId, chatGptImageRequestBody(req), signal);
    logger.info(
      { provider: 'chatgpt', model: req.model, status: resp.status, latencyMs: Date.now() - startedAt, inputImages: req.inputDataUrls.length },
      'ChatGPT image request',
    );
    if (!resp.ok || !resp.body) {
      const e = await describeCodexError(resp);
      throw imageError(`ChatGPT image request failed: HTTP ${e.status} ${e.message}`, e.status, e.code);
    }
    let text = '';
    for await (const ev of readSseEvents(resp.body)) {
      const event = ev as typeof ev & { item?: { type?: string; result?: string; content?: Array<{ text?: string }> } };
      if (event.type === 'response.output_item.done' && event.item?.type === 'image_generation_call' && event.item.result) {
        logger.info({ provider: 'chatgpt', model: req.model, latencyMs: Date.now() - startedAt }, 'ChatGPT image generated');
        const b64 = await flattenTransparency(event.item.result, req.inputDataUrls[0]);
        return { created: Math.floor(Date.now() / 1000), data: [{ b64_json: b64 }] };
      }
      if (event.type === 'response.output_item.done' && event.item?.type === 'message') {
        text += (event.item.content ?? []).map((c) => c.text ?? '').join(' ');
      }
      if (event.type === 'error' || event.type === 'response.failed') {
        const err = event.error ?? event.response?.error ?? { code: event.code, message: event.message };
        throw imageError(`ChatGPT image generation failed: ${err?.message ?? 'unknown error'}`, undefined, err?.code ?? null);
      }
    }
    throw imageError(`ChatGPT returned no image (${text.trim().slice(0, 300) || 'empty response'})`);
  };

  return {
    images: {
      generate: (params, options) =>
        call({ model: params.model ?? '', prompt: params.prompt, inputDataUrls: [], size: params.size, quality: params.quality }, options),
      edit: async (params, options) => {
        const inputDataUrls = await Promise.all(uploadablesOf(params.image).map((f) => uploadableToDataUrl(f)));
        let prompt = params.prompt;
        if (params.mask) {
          inputDataUrls.push(await uploadableToDataUrl(params.mask));
          prompt += MASK_HINT;
        }
        return call({ model: params.model ?? '', prompt, inputDataUrls, size: params.size, quality: params.quality }, options);
      },
    },
  };
}
