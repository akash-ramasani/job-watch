"use client";

import styles from "./TagCards.module.css";

/**
 * A choice between a few options as outlined cards (TagCards.module.css). An option with a `tag` ("Last used") has
 * it tucked into a notch at the card's top-right corner. Real radio buttons under the cards: the arrow keys move
 * between the options and a screen reader says "1 of 2".
 */
export function TagCards<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
  className,
}: {
  name: string;
  /** What is being chosen, for a screen reader. */
  label: string;
  options: { value: T; label: string; tag?: string | null }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={className ? `${styles.group} ${className}` : styles.group}>
      {options.map((o) => (
        <label key={o.value} className={styles.card} data-tagged={o.tag ? "" : undefined}>
          <span aria-hidden className={styles.outline}><span className={styles.shape} /></span>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className={styles.input} />
          <span className={styles.text}>{o.label}</span>
          {o.tag && <span className={styles.tag}>{o.tag}</span>}
        </label>
      ))}
    </div>
  );
}
