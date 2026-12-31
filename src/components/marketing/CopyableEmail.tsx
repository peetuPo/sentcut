import { useState } from 'react';
import { Check, CopySimple } from '@phosphor-icons/react';
import { useToastStore } from '../../store/toastStore.ts';

const SUPPORT_EMAIL = 'sentcut.support@gmail.com';

interface CopyableEmailProps {
  linkClassName: string;
}

export function CopyableEmail({ linkClassName }: CopyableEmailProps) {
  const [copied, setCopied] = useState(false);
  const showToast = useToastStore((state) => state.show);

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setCopied(true);
      showToast('Copied email address.');
      window.setTimeout(() => setCopied(false), 1600);
    } catch (error) {
      showToast(
        error instanceof Error ? `Could not copy email address: ${error.message}` : 'Could not copy email address.',
        { tone: 'error' }
      );
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <a className={linkClassName} href={`mailto:${SUPPORT_EMAIL}`}>
        {SUPPORT_EMAIL}
      </a>
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded text-[11px] text-[#77777E] transition-colors hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
        aria-label={copied ? 'Email address copied' : 'Copy email address'}
        onClick={() => void copyEmail()}
      >
        {copied ? <Check size={12} aria-hidden="true" /> : <CopySimple size={12} aria-hidden="true" />}
        <span>{copied ? 'copied' : 'copy'}</span>
      </button>
    </span>
  );
}
