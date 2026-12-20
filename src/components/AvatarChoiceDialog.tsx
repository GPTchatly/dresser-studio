// NEW (multi-pattern, PLAN-multi-pattern.md §5.6, D3): a pattern opened from a file that was saved on another avatar.
// Keep the current avatar (the pattern follows it), or use the file's avatar for every open pattern (one Undo step).
import { useEffect, useRef } from 'react';
import { UserRound } from 'lucide-react';
// NEW (i18n, M2): the dialog's words in the page's language (avatarChoice.*); the names it shows stay as given.
import { t } from '../i18n/index';

export function AvatarChoiceDialog({ name, current, file, patternCount, onChoose, onCancel }: {
  name: string; current: string; file: string; patternCount: number;
  onChoose: (choice: 'keep' | 'file') => void; onCancel: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    keepRef.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [onCancel]);
  const all = patternCount === 1 ? t('avatarChoice.forBoth') : t('avatarChoice.forAll', { count: patternCount + 1 });
  return <div className="dialog-backdrop"><div role="dialog" aria-modal="true" aria-label={t('avatarChoice.title')} className="confirm-dialog avatar-choice-dialog">
    <UserRound size={24}/>
    <h2>{t('avatarChoice.title')}</h2>
    <p>{t('avatarChoice.savedOn', { name, file, current })}</p>
    <div className="avatar-choice-buttons">
      <button ref={keepRef} type="button" className="button primary" onClick={() => onChoose('keep')}>{t('avatarChoice.keep')}<small>{t('avatarChoice.keepNote')}</small></button>
      <button type="button" className="button secondary" onClick={() => onChoose('file')}>{t('avatarChoice.useFile')}<small>{all}</small></button>
    </div>
    <button type="button" className="button ghost compact" onClick={onCancel}>{t('shell.cancel')}</button>
  </div></div>;
}
