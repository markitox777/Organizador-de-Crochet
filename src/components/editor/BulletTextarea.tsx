import { useRef } from 'react';
import type { TextareaHTMLAttributes } from 'react';

type Props = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'value' | 'onChange'
> & {
  value: string;
  onChange: (value: string) => void;
};

const BULLET = '• ';

export default function BulletTextarea({
  value,
  onChange,
  ...props
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  function updateValue(next: string, caret: number) {
    onChange(next);

    requestAnimationFrame(() => {
      const el = ref.current;

      if (el && document.activeElement === el) {
        el.setSelectionRange(caret, caret);
      }
    });
  }

  return (
    <textarea
      {...props}
      ref={ref}
      value={value}
      onChange={event => {
        const el = event.currentTarget;
        const raw = el.value;
        const caret = el.selectionStart;

        if (
          raw.trim() &&
          !raw.startsWith('•') &&
          !(event.nativeEvent as InputEvent).isComposing
        ) {
          updateValue(
            BULLET + raw,
            caret + BULLET.length
          );
        } else {
          onChange(raw);
        }
      }}
      onKeyDown={event => {
        props.onKeyDown?.(event);

        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey ||
          event.key !== 'Enter'
        ) {
          return;
        }

        event.preventDefault();

        const el = event.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;

        const lineStart =
          value.lastIndexOf('\n', start - 1) + 1;

        const currentLine = value.slice(
          lineStart,
          start
        );

        if (currentLine.trim() === '•') {
          updateValue(
            value.slice(0, lineStart) +
              value.slice(end),
            lineStart
          );
          return;
        }

        const insertion = value.trim()
          ? '\n' + BULLET
          : BULLET;

        updateValue(
          value.slice(0, start) +
            insertion +
            value.slice(end),
          start + insertion.length
        );
      }}
    />
  );
}