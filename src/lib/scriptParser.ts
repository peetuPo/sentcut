import { z } from 'zod';
import { reactionTypeSchema, scriptPersonSchema } from './schemas.ts';
import type { ChatScript, ReactionType, ScriptItem, ScriptPerson } from '../types/project.ts';

export interface ScriptValidationError {
  line: number;
  column?: number;
  message: string;
  fix: string;
}

export interface ParseScriptResult {
  ok: boolean;
  script?: ChatScript;
  errors: ScriptValidationError[];
}

const rawTextItemSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  text: z.string(),
  typing: z.number().min(0).max(30).optional(),
  delay: z.number().min(0).max(60).optional(),
  hold: z.number().min(0.1).max(60).optional(),
  sfx: z.boolean().optional(),
  voiceOverride: z.string().optional(),
  skipVoice: z.boolean().optional(),
});

const rawImageItemSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  image: z.string().min(1),
  typing: z.number().min(0).max(30).optional(),
  delay: z.number().min(0).max(60).optional(),
  hold: z.number().min(0.1).max(60).optional(),
  sfx: z.boolean().optional(),
  voiceOverride: z.string().optional(),
  skipVoice: z.boolean().optional(),
});

const rawWaitItemSchema = z.object({
  id: z.string().optional(),
  wait: z.number().min(0).max(60),
});

const rawReactItemSchema = z.object({
  id: z.string().optional(),
  react: reactionTypeSchema,
  by: z.string().min(1),
  to: z.string().min(1).default('previous'),
  delay: z.number().min(0).max(60).optional(),
});

const rawSystemItemSchema = z.object({
  id: z.string().optional(),
  system: z.string().min(1),
  delay: z.number().min(0).max(60).optional(),
});

const rawReadItemSchema = z.object({
  id: z.string().optional(),
  read: z.boolean(),
  by: z.string().optional(),
  label: z.string().optional(),
  delay: z.number().min(0).max(60).optional(),
});

const rawScriptSchema = z.object({
  chat: z.object({
    title: z.string(),
    type: z.enum(['direct', 'group']),
  }),
  people: z.array(scriptPersonSchema).min(1),
  timeline: z.array(z.record(z.string(), z.unknown())),
});

function makeItemId(): string {
  return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Find the 1-based line number of a JSON object element inside a top-level array field
 * (e.g. "people" or "timeline") for accurate error reporting.
 */
function findLineForArrayItem(source: string, key: string, targetIndex: number): number {
  const keyMatch = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(source);
  if (!keyMatch) return 1;

  let i = keyMatch.index + keyMatch[0].length;
  let depth = 1;
  let arrayItemIndex = -1;
  let inString = false;
  let escape = false;

  while (i < source.length && depth > 0) {
    const ch = source[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{' && depth === 1) {
      arrayItemIndex++;
      if (arrayItemIndex === targetIndex) {
        return source.slice(0, i).split('\n').length;
      }
      depth++;
    } else if (ch === '{' || ch === '[') {
      depth++;
    } else if (ch === '}' || ch === ']') {
      depth--;
    }
    i++;
  }

  return source.slice(0, keyMatch.index).split('\n').length;
}

function findLineForKey(source: string, key: string): number {
  const match = new RegExp(`"${key}"\\s*:`).exec(source);
  if (!match) return 1;
  return source.slice(0, match.index).split('\n').length;
}

function getJsonSyntaxPosition(source: string, errMessage: string): { line: number; column?: number } {
  const posMatch = /position\s+(\d+)/i.exec(errMessage);
  if (posMatch) {
    const offset = Math.min(source.length, Number(posMatch[1]));
    const before = source.slice(0, offset);
    const lines = before.split('\n');
    return { line: lines.length, column: lines[lines.length - 1].length + 1 };
  }
  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(errMessage);
  if (lineColMatch) {
    return { line: Number(lineColMatch[1]), column: Number(lineColMatch[2]) };
  }
  return { line: 1 };
}

function getSignature(item: ScriptItem): string {
  switch (item.kind) {
    case 'text':
      return `text|${item.from}|${item.text}`;
    case 'image':
      return `image|${item.from}|${item.image}`;
    case 'wait':
      return `wait|${item.wait}`;
    case 'react':
      return `react|${item.by}|${item.react}|${item.to}`;
    case 'system':
      return `system|${item.system}`;
    case 'read':
      return `read|${item.read}|${item.label ?? ''}`;
  }
}

/**
 * Reconciles newly parsed script items with previous items so unchanged messages
 * keep their exact internal IDs (preserving voice clips and timeline overrides).
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type ScriptItemWithoutId = DistributiveOmit<ScriptItem, 'id'>;

export function reconcileScriptIds(
  previous: ScriptItem[],
  next: ScriptItemWithoutId[],
  explicitIds: (string | undefined)[]
): ScriptItem[] {
  const used = new Set<string>();
  const bySignature = new Map<string, string[]>();

  for (const item of previous) {
    const sig = getSignature(item);
    const list = bySignature.get(sig) ?? [];
    list.push(item.id);
    bySignature.set(sig, list);
  }

  return next.map((item, idx) => {
    const explicit = explicitIds[idx];
    if (explicit && !used.has(explicit)) {
      used.add(explicit);
      return { ...item, id: explicit } as ScriptItem;
    }

    const sig = getSignature({ ...item, id: '' } as ScriptItem);
    const candidates = bySignature.get(sig);
    if (candidates && candidates.length > 0) {
      while (candidates.length > 0) {
        const candidateId = candidates.shift()!;
        if (!used.has(candidateId)) {
          used.add(candidateId);
          return { ...item, id: candidateId } as ScriptItem;
        }
      }
    }

    const prevAtIndex = previous[idx];
    if (
      prevAtIndex &&
      prevAtIndex.kind === item.kind &&
      !used.has(prevAtIndex.id) &&
      (item.kind !== 'text' || (prevAtIndex.kind === 'text' && prevAtIndex.from === item.from))
    ) {
      used.add(prevAtIndex.id);
      return { ...item, id: prevAtIndex.id } as ScriptItem;
    }

    const id = makeItemId();
    used.add(id);
    return { ...item, id } as ScriptItem;
  });
}

export function parseScriptJson(
  source: string,
  previousItems: ScriptItem[] = []
): ParseScriptResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      errors: [
        {
          line: 1,
          message: 'Script is empty.',
          fix: 'Paste a JSON object with "chat", "people", and "timeline", or click Copy format.',
        },
      ],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid JSON syntax.';
    const pos = getJsonSyntaxPosition(source, msg);
    return {
      ok: false,
      errors: [
        {
          line: pos.line,
          column: pos.column,
          message: msg.replace(/\s+in JSON.*/i, ''),
          fix: 'Check for missing commas, quotes, or brackets around this line.',
        },
      ],
    };
  }

  const rootResult = rawScriptSchema.safeParse(parsed);
  if (!rootResult.success) {
    const errors: ScriptValidationError[] = rootResult.error.issues.map((issue) => {
      const topKey = String(issue.path[0] ?? '');
      const line =
        topKey === 'people' && typeof issue.path[1] === 'number'
          ? findLineForArrayItem(source, 'people', issue.path[1])
          : topKey === 'timeline' && typeof issue.path[1] === 'number'
          ? findLineForArrayItem(source, 'timeline', issue.path[1])
          : topKey
          ? findLineForKey(source, topKey)
          : 1;

      const fieldPath = issue.path.join('.');
      return {
        line,
        message: fieldPath ? `${fieldPath}: ${issue.message}` : issue.message,
        fix:
          topKey === 'chat'
            ? 'Set "chat": { "title": "Name", "type": "direct" } (or "group").'
            : topKey === 'people'
            ? 'Provide a "people" array where each item has "id" and "name", and one has "isMe": true.'
            : 'Provide a "timeline" array containing message objects.',
      };
    });
    return { ok: false, errors };
  }

  const data = rootResult.data;
  const errors: ScriptValidationError[] = [];

  // Validate people uniqueness and single isMe
  const personIds = new Set<string>();
  data.people.forEach((person, idx) => {
    if (personIds.has(person.id)) {
      errors.push({
        line: findLineForArrayItem(source, 'people', idx),
        message: `Duplicate person id "${person.id}".`,
        fix: 'Give every person in "people" a unique "id".',
      });
    }
    personIds.add(person.id);
  });

  const meCount = data.people.filter((p) => p.isMe === true).length;
  if (meCount !== 1) {
    errors.push({
      line: findLineForKey(source, 'people'),
      message:
        meCount === 0
          ? 'No person is marked as "isMe": true.'
          : `${meCount} people are marked as "isMe": true.`,
      fix: 'Set "isMe": true on exactly one person in the "people" array.',
    });
  }

  const nextItems: ScriptItemWithoutId[] = [];
  const explicitIds: (string | undefined)[] = [];

  data.timeline.forEach((raw, idx) => {
    const line = findLineForArrayItem(source, 'timeline', idx);

    if ('text' in raw) {
      const r = rawTextItemSchema.safeParse(raw);
      if (!r.success) {
        errors.push({
          line,
          message: `Invalid text message: ${r.error.issues[0]?.message ?? 'check fields'}.`,
          fix: 'Use { "from": "personId", "text": "Message" } with optional "typing", "delay", or "sfx".',
        });
        return;
      }
      if (!personIds.has(r.data.from)) {
        errors.push({
          line,
          message: `Unknown sender "${r.data.from}".`,
          fix: `Add a person with "id": "${r.data.from}" in "people", or change "from" to an existing id.`,
        });
        return;
      }
      explicitIds.push(r.data.id);
      nextItems.push({
        kind: 'text',
        from: r.data.from,
        text: r.data.text,
        ...(r.data.typing !== undefined ? { typing: r.data.typing } : {}),
        ...(r.data.delay !== undefined ? { delay: r.data.delay } : {}),
        ...(r.data.hold !== undefined ? { hold: r.data.hold } : {}),
        ...(r.data.sfx !== undefined ? { sfx: r.data.sfx } : {}),
        ...(r.data.voiceOverride !== undefined ? { voiceOverride: r.data.voiceOverride } : {}),
        ...(r.data.skipVoice !== undefined ? { skipVoice: r.data.skipVoice } : {}),
      });
    } else if ('image' in raw) {
      const r = rawImageItemSchema.safeParse(raw);
      if (!r.success) {
        errors.push({
          line,
          message: `Invalid image message: ${r.error.issues[0]?.message ?? 'check fields'}.`,
          fix: 'Use { "from": "personId", "image": "asset:photo1" }.',
        });
        return;
      }
      if (!personIds.has(r.data.from)) {
        errors.push({
          line,
          message: `Unknown sender "${r.data.from}".`,
          fix: `Add a person with "id": "${r.data.from}" in "people", or change "from".`,
        });
        return;
      }
      explicitIds.push(r.data.id);
      nextItems.push({
        kind: 'image',
        from: r.data.from,
        image: r.data.image,
        ...(r.data.typing !== undefined ? { typing: r.data.typing } : {}),
        ...(r.data.delay !== undefined ? { delay: r.data.delay } : {}),
        ...(r.data.hold !== undefined ? { hold: r.data.hold } : {}),
        ...(r.data.sfx !== undefined ? { sfx: r.data.sfx } : {}),
      });
    } else if ('wait' in raw) {
      const r = rawWaitItemSchema.safeParse(raw);
      if (!r.success) {
        errors.push({
          line,
          message: 'Invalid wait item.',
          fix: 'Use { "wait": 2 } with a number of seconds between 0 and 60.',
        });
        return;
      }
      explicitIds.push(r.data.id);
      nextItems.push({ kind: 'wait', wait: r.data.wait });
    } else if ('react' in raw) {
      const r = rawReactItemSchema.safeParse(raw);
      if (!r.success) {
        errors.push({
          line,
          message: `Invalid reaction: ${r.error.issues[0]?.message ?? 'unsupported type'}.`,
          fix: 'Use "love", "like", "dislike", "laugh", "emphasize", or "question" with "by" and "to".',
        });
        return;
      }
      if (!personIds.has(r.data.by)) {
        errors.push({
          line,
          message: `Unknown reactor "${r.data.by}".`,
          fix: `Add a person with "id": "${r.data.by}" in "people", or update "by".`,
        });
        return;
      }
      explicitIds.push(r.data.id);
      nextItems.push({
        kind: 'react',
        react: r.data.react as ReactionType,
        by: r.data.by,
        to: r.data.to,
        ...(r.data.delay !== undefined ? { delay: r.data.delay } : {}),
      });
    } else if ('system' in raw) {
      const r = rawSystemItemSchema.safeParse(raw);
      if (!r.success) {
        errors.push({
          line,
          message: 'Invalid system line.',
          fix: 'Use { "system": "Today 11:48 PM" } with a non-empty string.',
        });
        return;
      }
      explicitIds.push(r.data.id);
      nextItems.push({
        kind: 'system',
        system: r.data.system,
        ...(r.data.delay !== undefined ? { delay: r.data.delay } : {}),
      });
    } else if ('read' in raw) {
      const r = rawReadItemSchema.safeParse(raw);
      if (!r.success) {
        errors.push({
          line,
          message: 'Invalid read receipt.',
          fix: 'Use { "read": true } or { "read": true, "label": "Read" }.',
        });
        return;
      }
      explicitIds.push(r.data.id);
      nextItems.push({
        kind: 'read',
        read: r.data.read,
        ...(r.data.by !== undefined ? { by: r.data.by } : {}),
        ...(r.data.label !== undefined ? { label: r.data.label } : {}),
        ...(r.data.delay !== undefined ? { delay: r.data.delay } : {}),
      });
    } else {
      errors.push({
        line,
        message: 'Unrecognized timeline item.',
        fix: 'Each item must specify one of: "text", "image", "wait", "react", "system", or "read".',
      });
    }
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const reconciled = reconcileScriptIds(previousItems, nextItems, explicitIds);

  return {
    ok: true,
    errors: [],
    script: {
      chat: data.chat,
      people: data.people as ScriptPerson[],
      timeline: reconciled,
    },
  };
}

/**
 * Serializes a ChatScript into the clean user-facing JSON format
 * (omitting internal item IDs so the script remains clean and readable).
 */
export function serializeScriptJson(script: ChatScript): string {
  const timeline = script.timeline.map((item) => {
    switch (item.kind) {
      case 'text': {
        const obj: Record<string, unknown> = { from: item.from, text: item.text };
        if (item.typing !== undefined) obj.typing = item.typing;
        if (item.delay !== undefined) obj.delay = item.delay;
        if (item.hold !== undefined) obj.hold = item.hold;
        if (item.sfx !== undefined) obj.sfx = item.sfx;
        if (item.voiceOverride !== undefined) obj.voiceOverride = item.voiceOverride;
        if (item.skipVoice !== undefined) obj.skipVoice = item.skipVoice;
        return obj;
      }
      case 'image': {
        const obj: Record<string, unknown> = { from: item.from, image: item.image };
        if (item.typing !== undefined) obj.typing = item.typing;
        if (item.delay !== undefined) obj.delay = item.delay;
        if (item.hold !== undefined) obj.hold = item.hold;
        if (item.sfx !== undefined) obj.sfx = item.sfx;
        return obj;
      }
      case 'wait':
        return { wait: item.wait };
      case 'react': {
        const obj: Record<string, unknown> = {
          react: item.react,
          by: item.by,
          to: item.to,
        };
        if (item.delay !== undefined) obj.delay = item.delay;
        return obj;
      }
      case 'system': {
        const obj: Record<string, unknown> = { system: item.system };
        if (item.delay !== undefined) obj.delay = item.delay;
        return obj;
      }
      case 'read': {
        const obj: Record<string, unknown> = { read: item.read };
        if (item.by !== undefined) obj.by = item.by;
        if (item.label !== undefined) obj.label = item.label;
        if (item.delay !== undefined) obj.delay = item.delay;
        return obj;
      }
    }
  });

  const payload = {
    chat: script.chat,
    people: script.people.map((p) => {
      const out: Record<string, unknown> = { id: p.id, name: p.name };
      if (p.isMe) out.isMe = true;
      if (p.avatar !== undefined) out.avatar = p.avatar;
      return out;
    }),
    timeline,
  };

  return JSON.stringify(payload, null, 2);
}

export const SCRIPT_FORMAT_TEMPLATE = `{
  "chat": { "title": "Alex", "type": "direct" },
  "people": [
    { "id": "me", "name": "Me", "isMe": true },
    { "id": "alex", "name": "Alex", "avatar": null }
  ],
  "timeline": [
    { "system": "Today 9:41 PM" },
    { "from": "alex", "text": "Are you free tonight?" },
    { "from": "me", "text": "Maybe, what's up?" },
    { "wait": 1.5 },
    { "from": "alex", "text": "I have something to tell you", "typing": 1.5 },
    { "react": "question", "by": "me", "to": "previous" },
    { "read": true }
  ]
}`;

export const AI_CHATBOT_INSTRUCTIONS = `Write a short-form text message story strictly as valid JSON using this exact schema. Do not include markdown fences or commentary outside the JSON.

Schema rules:
- "chat": { "title": string, "type": "direct" | "group" }
- "people": array of characters. Each has { "id": string, "name": string, "isMe"?: boolean, "avatar"?: null }. Exactly ONE person must have "isMe": true.
- "timeline": array of items. Supported item types:
  - Text message: { "from": "<person_id>", "text": "<message>", "typing"?: <seconds>, "delay"?: <seconds>, "sfx"?: boolean }
  - Image message: { "from": "<person_id>", "image": "asset:<name>" }
  - Pause: { "wait": <seconds> }
  - Reaction tapback: { "react": "love" | "like" | "dislike" | "laugh" | "emphasize" | "question", "by": "<person_id>", "to": "previous" }
  - System timestamp/label: { "system": "Today 11:48 PM" }
  - Read receipt: { "read": true }

Keep messages snappy, natural, and conversational for a vertical video story.`;
