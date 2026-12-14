'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type TextareaHTMLAttributes } from 'react';
import { fetchMembers } from '@/lib/api';
import { mentionQuery } from '@/lib/mentions';
import type { MentionMember } from '@/lib/types';

const SHOWN = 6;

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'onKeyDown'> & {
  value: string;
  onChange: (value: string) => void;
  onPick: (member: MentionMember) => void;
};

/** A textarea where typing @ lists members to tag. For signed-in members only. */
export default function MentionTextarea({ value, onChange, onPick, ...rest }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [members, setMembers] = useState<MentionMember[]>([]);
  const [typing, setTyping] = useState<{ start: number; query: string } | null>(null);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    // If the list can't be loaded, typing @ just stays plain text.
    fetchMembers().then(setMembers, () => {});
  }, []);

  const wanted = typing?.query.toLowerCase() ?? '';
  // Names that start with what was typed come first, then names that contain it.
  const matches = typing
    ? [
        ...members.filter((m) => m.name.toLowerCase().startsWith(wanted)),
        ...members.filter((m) => !m.name.toLowerCase().startsWith(wanted) && m.name.toLowerCase().includes(wanted)),
      ].slice(0, SHOWN)
    : [];
  const open = matches.length > 0;
  const current = Math.min(index, matches.length - 1);

  /** Works out whether the cursor is now just after an "@abc". */
  function look(el: HTMLTextAreaElement) {
    const next = el.selectionStart === el.selectionEnd ? mentionQuery(el.value, el.selectionStart) : null;
    if (next?.start !== typing?.start || next?.query !== typing?.query) setIndex(0);
    setTyping(next);
  }

  function pick(member: MentionMember) {
    if (!typing) return;
    const before = `${value.slice(0, typing.start)}@${member.name} `;
    onChange(before + value.slice(typing.start + 1 + typing.query.length).replace(/^ /, ''));
    onPick(member);
    setTyping(null);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(before.length, before.length);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      setIndex((current + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
    } else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      pick(matches[current]);
    } else if (e.key === 'Escape') {
      setTyping(null); // closes the list only, not the comment box or the panel
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <>
      <textarea
        {...rest}
        ref={box}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          look(e.target);
        }}
        onSelect={(e) => look(e.currentTarget)}
        onBlur={() => setTyping(null)}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <div className="cmt-mentions" role="listbox" aria-label="Tag a member">
          {matches.map((m, i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === current}
              key={m.id}
              // Keeps the cursor in the text box while the name is clicked.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(m)}
            >
              @{m.name}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
