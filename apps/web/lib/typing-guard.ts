/** Keys with which a person is done with a field. */
const LEAVES = new Set(["Tab", "Enter", "Escape"]);
/** Keys that mean something while typing. The others, such as F5, are never held back. */
const TYPED = /^(?:.|Backspace|Delete|Enter|Escape|Arrow(?:Left|Right|Up|Down)|Home|End)$/u;

/**
 * Keys belong to the text field that has the focus until the person leaves it:
 * with Tab, Enter or Escape, with a click, or by moving the focus. If the field
 * goes away while they are typing, the rest of the word reaches the page, where
 * "s" splits a chord. This tells such stray keys from shortcuts.
 */
export class TypingGuard<Field> {
  readonly #isThere: (field: Field) => boolean;
  #field: Field | null = null;

  constructor(isThere: (field: Field) => boolean) {
    this.#isThere = isThere;
  }

  /** A text field has the focus now. It can go away before its first letter. */
  enter(field: Field): void {
    this.#field = field;
  }

  /** The person clicked somewhere, so what they type next is meant for that. */
  leave(): void {
    this.#field = null;
  }

  /** `field` is the text field that has the focus, if one has. True when the key was meant for a field that has gone. */
  isStray(key: string, field: Field | null): boolean {
    if (field) {
      this.#field = LEAVES.has(key) ? null : field;
      return false;
    }
    if (this.#field && this.#isThere(this.#field)) this.#field = null;
    if (!this.#field || (key !== "Tab" && !TYPED.test(key))) return false;
    if (LEAVES.has(key)) this.#field = null;
    return key !== "Tab";
  }
}
