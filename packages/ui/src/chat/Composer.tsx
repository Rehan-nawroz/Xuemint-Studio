import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SkillId } from '@xuemint/schema';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import type { ChatPicture } from './transport.js';
import { CHAT_SKILLS, skillOf } from './skills.js';

type Draft = ChatPicture & { id: string; name: string; url: string };

/** The widest edge a picture keeps; larger photos are scaled down before they leave this window. */
const MAX_EDGE = 1400;
/** The server refuses a picture above 4 MB of base64, so the encode stays well under it. */
const MAX_BYTES = 3_400_000;
const MAX_PICTURES = 4;

let sequence = 0;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That picture could not be read.'));
    image.src = url;
  });
}

/**
 * Pictures arrive as files from the picker, a drop or a paste. They are scaled and re-encoded
 * here so the turn stays small and every provider receives a format it understands.
 */
async function readPicture(file: File): Promise<Draft | null> {
  if (!file.type.startsWith('image/')) return null;
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('That picture could not be read.'));
    reader.readAsDataURL(file);
  });
  if (url === '') return null;
  const image = await loadImage(url);
  const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
  const context = canvas.getContext('2d');
  if (context === null) return null;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  let data = canvas.toDataURL('image/jpeg', 0.85).split(',')[1] ?? '';
  if (data.length > MAX_BYTES) data = canvas.toDataURL('image/jpeg', 0.62).split(',')[1] ?? '';
  if (data === '') return null;
  return {
    id: `pic_${++sequence}`,
    name: file.name,
    mime: 'image/jpeg',
    data,
    url: `data:image/jpeg;base64,${data}`,
  };
}

/**
 * The composer from the reference: a soft shell that holds the picture chips, then the field
 * itself with the add menu, the model chip and the round send.
 */
export function Composer({
  busy,
  stopping = false,
  onSend,
  onStop,
  onStarter,
  model,
  starters,
  skill = null,
  onSkillChange,
}: {
  busy: boolean;
  stopping?: boolean;
  onSend: (message: string, pictures: ChatPicture[]) => void;
  onStop: () => void;
  onStarter?: (prompt: string) => void;
  model?: ReactNode;
  starters: readonly string[];
  /** The working method riding with the next turns, when the person picked one. */
  skill?: SkillId | null;
  onSkillChange?: (skill: SkillId | null) => void;
}) {
  const [text, setText] = useState('');
  const [pictures, setPictures] = useState<Draft[]>([]);
  const [suggest, setSuggest] = useState(false);
  const [dropping, setDropping] = useState(false);
  const t = useT();
  const area = useRef<HTMLTextAreaElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);

  /* The field grows with the thought instead of showing a tiny fixed box. */
  useEffect(() => {
    const element = area.current;
    if (element === null) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(150, element.scrollHeight)}px`;
  }, [text]);

  useEffect(() => {
    if (!suggest) return;
    const outside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      if (root.current?.contains(event.target) === true) return;
      setSuggest(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSuggest(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [suggest]);

  async function add(files: Iterable<File>): Promise<void> {
    const imageFiles = [...files].filter((file) => file.type.startsWith('image/')).slice(0, MAX_PICTURES);
    if (imageFiles.length === 0) return;
    const read = await Promise.all(imageFiles.map((file) => readPicture(file).catch(() => null)));
    setPictures((current) => [...current, ...read.filter((picture): picture is Draft => picture !== null)].slice(0, MAX_PICTURES));
  }

  function remove(id: string): void {
    setPictures((current) => current.filter((picture) => picture.id !== id));
  }

  function submit(): void {
    const value = text.trim();
    if ((value === '' && pictures.length === 0) || busy) return;
    setText('');
    setPictures([]);
    onSend(value, pictures.map(({ mime, data }) => ({ mime, data })));
  }

  const full = pictures.length >= MAX_PICTURES;
  const active = skillOf(skill);
  const placeholder = busy
    ? t('chat.workingPlaceholder')
    : active === undefined
      ? t('chat.askPlaceholder')
      : t(active.placeholder);

  return (
    <div className="chat-composer">
      <div
        className={`chat-composer__shell${dropping ? ' chat-composer__shell--drop' : ''}`}
        ref={root}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDropping(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDropping(false);
          void add(event.dataTransfer.files);
        }}
      >
        {suggest ? (
          <div className="chat-composer__menu" role="menu" aria-label={t('chat.startingPoints')}>
            <button
              type="button"
              role="menuitem"
              className="chat-composer__menu-row"
              disabled={busy || full}
              onClick={() => {
                setSuggest(false);
                picker.current?.click();
              }}
            >
              <Icon name="image" size={12} />
              {t('chat.attachPicture')}
              <em>{full ? t('chat.fourAtMost') : t('chat.dropOrPaste')}</em>
            </button>
            <span className="chat-composer__menu-rule" role="separator" />
            <span className="chat-composer__menu-label" role="presentation">{t('chat.skills')}</span>
            {CHAT_SKILLS.map((entry) => {
              const selected = skill === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className="chat-composer__menu-row chat-composer__menu-row--skill"
                  disabled={busy}
                  onClick={() => {
                    setSuggest(false);
                    onSkillChange?.(selected ? null : entry.id);
                  }}
                >
                  <Icon name={entry.icon} size={12} />
                  <span className="chat-composer__menu-copy">
                    <strong>{t(entry.label)}</strong>
                    <small>{t(entry.hint)}</small>
                  </span>
                  {selected ? <Icon name="check" size={11} className="chat-composer__menu-check" /> : null}
                </button>
              );
            })}
            <span className="chat-composer__menu-rule" role="separator" />
            {starters.map((prompt) => (
              <button
                key={prompt}
                type="button"
                role="menuitem"
                className="chat-composer__menu-row"
                disabled={busy}
                onClick={() => {
                  setSuggest(false);
                  onStarter?.(prompt);
                }}
              >
                <span>{prompt}</span>
              </button>
            ))}
          </div>
        ) : null}

        {active === undefined ? null : (
          <div className="chat-skill-chip">
            <span className="chat-skill-chip__icon" aria-hidden="true">
              <Icon name={active.icon} size={11} />
            </span>
            <span className="chat-skill-chip__prefix">{t('chat.skillActive')}</span>
            <strong className="chat-skill-chip__name">{t(active.label)}</strong>
            <button
              type="button"
              className="chat-skill-chip__remove"
              aria-label={t('chat.clearSkill')}
              title={t('chat.clearSkill')}
              disabled={busy}
              onClick={() => onSkillChange?.(null)}
            >
              <Icon name="close" size={9} />
            </button>
          </div>
        )}

        {pictures.length === 0 ? null : (
          <ul className="chat-attach" aria-label={t('chat.attachedPictures')}>
            {pictures.map((picture) => (
              <li className="chat-attach__chip" key={picture.id}>
                <img className="chat-attach__shot" src={picture.url} alt="" />
                <span className="chat-attach__name" title={picture.name}>{picture.name}</span>
                <button
                  type="button"
                  className="chat-attach__remove"
                  aria-label={t('chat.removePicture', { name: picture.name })}
                  disabled={busy}
                  onClick={() => remove(picture.id)}
                >
                  <Icon name="close" size={9} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="chat-composer__box">
          <textarea
            id="chat-message"
            ref={area}
            aria-label={t('chat.message')}
            value={text}
            rows={1}
            disabled={busy}
            placeholder={placeholder}
            title={t('chat.composerTitle')}
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => {
              const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
              if (files.length === 0) return;
              event.preventDefault();
              void add(files);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
          />

          <div className="chat-composer__bar">
            <button
              type="button"
              className="chat-composer__add"
              aria-label={t('chat.addPicture')}
              aria-haspopup="menu"
              aria-expanded={suggest}
              disabled={busy}
              onClick={() => setSuggest((value) => !value)}
            >
              <Icon name="plus" size={14} />
            </button>
            <input
              ref={picker}
              className="chat-composer__picker"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = '';
                void add(files);
              }}
            />
            <span className="chat-composer__spacer" />
            {model}
            {busy ? (
              <button
                type="button"
                className="chat-composer__send chat-composer__send--stop"
                aria-label={stopping ? t('chat.stopping') : t('chat.stop')}
                disabled={stopping}
                onClick={onStop}
              >
                <span className="chat-composer__stop" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="chat-composer__send"
                aria-label={t('chat.send')}
                disabled={text.trim() === '' && pictures.length === 0}
                onClick={submit}
              >
                <Icon name="arrowLeft" size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
