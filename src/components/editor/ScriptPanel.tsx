import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Check,
  Code,
  Copy,
  MagicWand,
  Plus,
  Rows,
  Trash,
  Warning,
} from '@phosphor-icons/react';
import {
  AI_CHATBOT_INSTRUCTIONS,
  parseScriptJson,
  SCRIPT_FORMAT_TEMPLATE,
  serializeScriptJson,
  type ScriptValidationError,
} from '../../lib/scriptParser.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';

type TokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' | 'plain';

interface HighlightToken {
  text: string;
  kind: TokenKind;
}

const TOKEN_COLORS: Record<TokenKind, string> = {
  key: 'text-[#C7C7CC]',
  string: 'text-[#9EC5A8]',
  number: 'text-[#D6B78A]',
  boolean: 'text-[#A6B8DC]',
  null: 'text-[#8E8E93]',
  punct: 'text-[#6E6E73]',
  plain: 'text-[#F2F2F3]',
};

function tokenizeJsonLine(line: string): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  const regex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\b(null)\b|(-?\d+(?:\.\d+)?)|([{}[\],:])|(\s+)|([^"{}[\],:\s]+)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match[1]) {
      if (match[2]) {
        tokens.push({ text: match[1], kind: 'key' });
        tokens.push({ text: match[2], kind: 'punct' });
      } else {
        tokens.push({ text: match[1], kind: 'string' });
      }
    } else if (match[3]) {
      tokens.push({ text: match[3], kind: 'boolean' });
    } else if (match[4]) {
      tokens.push({ text: match[4], kind: 'null' });
    } else if (match[5]) {
      tokens.push({ text: match[5], kind: 'number' });
    } else if (match[6]) {
      tokens.push({ text: match[6], kind: 'punct' });
    } else {
      tokens.push({ text: match[0], kind: 'plain' });
    }
  }
  return tokens;
}

export function ScriptPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedItemId = useEditorStore((s) => s.selectedItemId);
  const setScript = useEditorStore((s) => s.setScript);
  const selectItem = useEditorStore((s) => s.selectItem);
  const deleteScriptItem = useEditorStore((s) => s.deleteScriptItem);
  const addTextMessage = useEditorStore((s) => s.addTextMessage);
  const showToast = useToastStore((s) => s.show);

  const [viewMode, setViewMode] = useState<'json' | 'list'>('json');
  const [draft, setDraft] = useState('');
  const [errors, setErrors] = useState<ScriptValidationError[]>([]);
  const [copiedKey, setCopiedKey] = useState<'format' | 'ai' | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const lastSyncedRef = useRef<string>('');
  const isInternalEditRef = useRef(false);

  // Sync draft when project opens or script changes externally (e.g. Inspector edit / Undo / Redo)
  useEffect(() => {
    if (!project) return;
    const serialized = serializeScriptJson(project.script);
    if (isInternalEditRef.current) {
      isInternalEditRef.current = false;
      lastSyncedRef.current = serialized;
      return;
    }
    if (serialized !== lastSyncedRef.current) {
      lastSyncedRef.current = serialized;
      setDraft(serialized);
      setErrors([]);
    }
  }, [project]);

  const lines = useMemo(() => draft.split('\n'), [draft]);
  const errorLines = useMemo(() => new Set(errors.map((e) => e.line)), [errors]);

  if (!project) return null;

  const handleDraftChange = (nextText: string) => {
    setDraft(nextText);
    const result = parseScriptJson(nextText, project.script.timeline);
    setErrors(result.errors);
    if (result.ok && result.script) {
      isInternalEditRef.current = true;
      lastSyncedRef.current = serializeScriptJson(result.script);
      setScript('Edit script', result.script);
    }
  };

  const replaceEditorSelection = (
    textarea: HTMLTextAreaElement,
    replacement: string,
    start = textarea.selectionStart,
    end = textarea.selectionEnd
  ) => {
    const nextText =
      textarea.value.slice(0, start) + replacement + textarea.value.slice(end);
    handleDraftChange(nextText);
    const cursor = start + replacement.length;
    window.requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(cursor, cursor);
    });
  };

  const handleEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const textarea = event.currentTarget;
    const { selectionStart, selectionEnd, value } = textarea;

    if (event.key === 'Tab') {
      event.preventDefault();
      if (!event.shiftKey) {
        replaceEditorSelection(textarea, '  ');
        return;
      }

      const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
      const leading = value.slice(lineStart, selectionStart);
      const removeCount = leading.endsWith('  ') ? 2 : leading.endsWith(' ') ? 1 : 0;
      if (removeCount > 0) {
        replaceEditorSelection(
          textarea,
          '',
          selectionStart - removeCount,
          selectionStart
        );
      }
      return;
    }

    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }

    event.preventDefault();
    const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
    const linePrefix = value.slice(lineStart, selectionStart);
    const indentation = /^\s*/.exec(linePrefix)?.[0] ?? '';
    const lastCharacter = linePrefix.trimEnd().slice(-1);
    const extraIndent = lastCharacter === '{' || lastCharacter === '[' ? '  ' : '';
    replaceEditorSelection(
      textarea,
      `\n${indentation}${extraIndent}`,
      selectionStart,
      selectionEnd
    );
  };

  const handleScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const handleFormat = () => {
    const result = parseScriptJson(draft, project.script.timeline);
    if (!result.ok || !result.script) {
      setErrors(result.errors);
      showToast('Fix validation errors before formatting.', { tone: 'error' });
      return;
    }
    const formatted = serializeScriptJson(result.script);
    setDraft(formatted);
    lastSyncedRef.current = formatted;
    setErrors([]);
  };

  const copyText = async (key: 'format' | 'ai', text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast(message);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1600);
    } catch {
      showToast('Clipboard access failed.', { tone: 'error' });
    }
  };

  const jumpToLine = (lineNum: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const allLines = draft.split('\n');
    const clamped = Math.max(1, Math.min(allLines.length, lineNum));
    let offset = 0;
    for (let i = 0; i < clamped - 1; i++) {
      offset += allLines[i].length + 1;
    }
    ta.focus();
    ta.setSelectionRange(offset, offset + (allLines[clamped - 1]?.length ?? 0));
    const lineHeight = 19;
    ta.scrollTop = Math.max(0, (clamped - 3) * lineHeight);
    handleScroll();
  };

  const peopleById = new Map(project.script.people.map((p) => [p.id, p]));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-[#232327] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex rounded-[6px] bg-[#1C1C1F] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('json')}
              className={`flex h-[22px] items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors ${
                viewMode === 'json'
                  ? 'bg-[#2E2E33] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              <Code size={12} />
              JSON
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex h-[22px] items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#2E2E33] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              <Rows size={12} />
              Items ({project.script.timeline.length})
            </button>
          </div>

          <div className="flex items-center gap-0.5">
            {viewMode === 'json' && (
              <IconButton label="Format JSON" onClick={handleFormat}>
                <MagicWand size={13} />
              </IconButton>
            )}
            <IconButton label="Add message" onClick={() => addTextMessage()}>
              <Plus size={13} />
            </IconButton>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="secondary"
            className="h-[26px] text-[11px]"
            onClick={() =>
              void copyText('format', SCRIPT_FORMAT_TEMPLATE, 'Copied script format template')
            }
          >
            {copiedKey === 'format' ? <Check size={12} /> : <Copy size={12} />}
            Copy format
          </Button>
          <Button
            variant="secondary"
            className="h-[26px] text-[11px]"
            onClick={() =>
              void copyText(
                'ai',
                AI_CHATBOT_INSTRUCTIONS,
                'Copied instructions for AI chatbot'
              )
            }
          >
            {copiedKey === 'ai' ? <Check size={12} /> : <Copy size={12} />}
            Copy AI prompt
          </Button>
        </div>
      </div>

      {viewMode === 'json' ? (
        <>
          {/* Syntax-highlighted editor with line numbers */}
          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#0F0F11]">
            {/* Line number gutter */}
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-[36px] shrink-0 overflow-hidden border-r border-[#1E1E22] bg-[#111114] py-2.5 pr-2 text-right font-mono text-[11px] leading-[19px] tabular-nums select-none"
            >
              {lines.map((_, idx) => {
                const lineNum = idx + 1;
                const hasErr = errorLines.has(lineNum);
                return (
                  <div
                    key={lineNum}
                    className={
                      hasErr
                        ? 'rounded-r bg-[rgba(200,75,75,0.22)] font-medium text-[#E88A8A]'
                        : 'text-[#55555A]'
                    }
                  >
                    {lineNum}
                  </div>
                );
              })}
            </div>

            {/* Highlighted code layer + transparent textarea */}
            <div className="relative min-w-0 flex-1 overflow-hidden">
              <pre
                ref={preRef}
                aria-hidden="true"
                className="pointer-events-none m-0 h-full w-full overflow-hidden whitespace-pre py-2.5 px-3 font-mono text-[11.5px] leading-[19px]"
              >
                {lines.map((line, idx) => {
                  const lineNum = idx + 1;
                  const tokens = tokenizeJsonLine(line);
                  return (
                    <div
                      key={lineNum}
                      className={
                        errorLines.has(lineNum) ? 'bg-[rgba(200,75,75,0.12)]' : ''
                      }
                    >
                      {tokens.length === 0 ? '\u00a0' : tokens.map((t, ti) => (
                        <span key={ti} className={TOKEN_COLORS[t.kind]}>
                          {t.text}
                        </span>
                      ))}
                    </div>
                  );
                })}
              </pre>

              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onScroll={handleScroll}
                onKeyDown={handleEditorKeyDown}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                wrap="off"
                aria-label="Script JSON editor"
                className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent py-2.5 px-3 font-mono text-[11.5px] leading-[19px] text-transparent caret-white selection:bg-[#65748B]/50 selection:text-transparent focus:outline-none"
              />
            </div>
          </div>

          {/* Live validation status drawer */}
          <div className="shrink-0 border-t border-[#232327] bg-[#141416]">
            {errors.length === 0 ? (
              <div className="flex h-[28px] items-center gap-1.5 px-3 text-[11px] text-[#8E8E93]">
                <Check size={12} />
                <span>Valid script</span>
                <span aria-hidden="true" className="text-[#55555A]">·</span>
                <span className="tabular-nums text-[#55555A]">
                  {project.script.timeline.length} items
                </span>
              </div>
            ) : (
              <div className="max-h-[148px] overflow-y-auto p-2">
                <div className="flex flex-col gap-1.5">
                  {errors.slice(0, 6).map((err, i) => (
                    <button
                      key={`${err.line}-${i}`}
                      type="button"
                      onClick={() => jumpToLine(err.line)}
                      className="flex flex-col gap-0.5 rounded-[6px] bg-[rgba(200,75,75,0.12)] px-2.5 py-2 text-left transition-colors hover:bg-[rgba(200,75,75,0.2)]"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#E88A8A]">
                        <Warning size={12} className="shrink-0" />
                        <span className="tabular-nums">Line {err.line}:</span>
                        <span className="truncate">{err.message}</span>
                      </div>
                      <p className="pl-[18px] text-[10.5px] leading-snug text-[#D4A5A5]">
                        {err.fix}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Interactive message list view — syncs bidirectionally with JSON and Inspector */
        <div className="flex-1 overflow-y-auto p-2">
          {project.script.timeline.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
              <p className="text-[12px] text-[#8E8E93]">No items in script yet.</p>
              <Button
                variant="secondary"
                className="mt-3"
                onClick={() => addTextMessage()}
              >
                <Plus size={12} />
                Add message
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {project.script.timeline.map((item, idx) => {
                const isSelected = selectedItemId === item.id;
                let primaryLabel = '';
                let metaLabel = '';

                if (item.kind === 'text') {
                  primaryLabel = item.text || '(empty message)';
                  metaLabel = peopleById.get(item.from)?.name ?? item.from;
                } else if (item.kind === 'image') {
                  primaryLabel = item.image;
                  metaLabel = `${peopleById.get(item.from)?.name ?? item.from} · Image`;
                } else if (item.kind === 'wait') {
                  primaryLabel = `Wait ${item.wait}s`;
                  metaLabel = 'Pause';
                } else if (item.kind === 'react') {
                  primaryLabel = `React: ${item.react}`;
                  metaLabel = `By ${peopleById.get(item.by)?.name ?? item.by}`;
                } else if (item.kind === 'system') {
                  primaryLabel = item.system;
                  metaLabel = 'System';
                } else {
                  primaryLabel = item.label ?? (item.read ? 'Read' : 'Delivered');
                  metaLabel = 'Receipt';
                }

                return (
                  <div
                    key={item.id}
                    className={`group flex items-center gap-2 rounded-[6px] px-2.5 py-2 transition-colors ${
                      isSelected
                        ? 'bg-[#252529] text-[#F2F2F3]'
                        : 'text-[#8E8E93] hover:bg-[#1C1C1F] hover:text-[#F2F2F3]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => selectItem(item.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5 text-[10.5px] text-[#8E8E93]">
                        <span className="tabular-nums text-[#55555A]">{idx + 1}</span>
                        <span className="truncate">{metaLabel}</span>
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-[#F2F2F3]">
                        {primaryLabel}
                      </p>
                    </button>
                    <IconButton
                      label="Delete item"
                      destructive
                      onClick={() => deleteScriptItem(item.id)}
                      className="h-[24px] w-[24px] opacity-0 group-hover:opacity-100 focus:opacity-100"
                    >
                      <Trash size={12} />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
