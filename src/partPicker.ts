import type { CatalogPart } from "./protocol";

/**
 * Part dropdown that shows a preview image of each part.
 * Images are pre-rendered at default settings into public/thumbs (npm run thumbnails).
 * Follows the ARIA "select-only combobox" pattern: a button that opens a listbox.
 */
export class PartPicker {
  onChange: (id: string) => void = () => {};
  private button: HTMLButtonElement;
  private list: HTMLUListElement;
  private parts: CatalogPart[] = [];
  private value = "";
  private active = -1;

  constructor(
    private host: HTMLElement,
    private thumbUrl: (p: CatalogPart) => string,
  ) {
    host.classList.add("picker");
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "picker-button";
    this.button.setAttribute("role", "combobox");
    this.button.setAttribute("aria-haspopup", "listbox");
    this.button.setAttribute("aria-expanded", "false");
    this.button.setAttribute("aria-label", "Part");
    this.list = document.createElement("ul");
    this.list.className = "picker-list";
    this.list.id = `${host.id || "picker"}-list`;
    this.list.setAttribute("role", "listbox");
    this.list.tabIndex = -1;
    this.list.hidden = true;
    this.button.setAttribute("aria-controls", this.list.id);
    host.replaceChildren(this.button, this.list);

    this.button.onclick = () => (this.isOpen ? this.close() : this.open());
    this.button.onkeydown = (e) => this.onKey(e);
    this.list.onkeydown = (e) => this.onKey(e);
    document.addEventListener("pointerdown", (e) => {
      if (this.isOpen && !host.contains(e.target as Node)) this.close(false);
    });
  }

  get isOpen() {
    return !this.list.hidden;
  }

  setParts(parts: CatalogPart[]) {
    this.parts = parts;
    this.list.replaceChildren(
      ...parts.map((p, i) => {
        const li = document.createElement("li");
        li.id = `${this.list.id}-${p.id}`;
        li.setAttribute("role", "option");
        li.className = "picker-option";
        li.append(this.thumb(p), this.caption(p));
        li.onclick = () => this.choose(i);
        li.onpointermove = () => this.setActive(i, false);
        return li;
      }),
    );
    if (this.value) this.setValue(this.value);
  }

  setValue(id: string) {
    this.value = id;
    const part = this.parts.find((p) => p.id === id);
    if (!part) return;
    this.button.replaceChildren(this.thumb(part), this.caption(part), chevron());
    [...this.list.children].forEach((li, i) => li.setAttribute("aria-selected", String(this.parts[i].id === id)));
  }

  private thumb(p: CatalogPart) {
    const box = document.createElement("span");
    box.className = "picker-thumb";
    const img = document.createElement("img");
    img.src = this.thumbUrl(p);
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.onerror = () => img.remove();
    box.appendChild(img);
    return box;
  }

  private caption(p: CatalogPart) {
    const span = document.createElement("span");
    span.className = "picker-label";
    span.textContent = p.label;
    if (p.heavy) {
      const tag = document.createElement("small");
      tag.className = "picker-tag";
      tag.textContent = "slow";
      tag.title = "Textured part: takes up to a minute to render";
      span.append(" ", tag);
    }
    return span;
  }

  open() {
    this.list.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this.setActive(Math.max(0, this.parts.findIndex((p) => p.id === this.value)));
    this.list.focus({ preventScroll: true });
  }

  close(focusButton = true) {
    this.list.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    this.button.removeAttribute("aria-activedescendant");
    this.list.removeAttribute("aria-activedescendant");
    if (focusButton) this.button.focus();
  }

  private choose(i: number) {
    const id = this.parts[i]?.id;
    this.close();
    if (id && id !== this.value) {
      this.setValue(id);
      this.onChange(id);
    }
  }

  private setActive(i: number, scroll = true) {
    const items = [...this.list.children] as HTMLElement[];
    if (!items.length) return;
    this.active = Math.min(items.length - 1, Math.max(0, i));
    items.forEach((li, j) => li.classList.toggle("active", j === this.active));
    this.list.setAttribute("aria-activedescendant", items[this.active].id);
    if (scroll) items[this.active].scrollIntoView({ block: "nearest" });
  }

  /** Columns in the open grid, so Up/Down move by a row. */
  private columns() {
    const cols = getComputedStyle(this.list).gridTemplateColumns.split(" ").filter(Boolean).length;
    return Math.max(1, cols);
  }

  private onKey(e: KeyboardEvent) {
    if (!this.isOpen) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        this.open();
      }
      return;
    }
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: this.columns(),
      ArrowUp: -this.columns(),
    };
    if (e.key in step) this.setActive(this.active + step[e.key]);
    else if (e.key === "Home") this.setActive(0);
    else if (e.key === "End") this.setActive(this.parts.length - 1);
    else if (e.key === "Enter" || e.key === " ") this.choose(this.active);
    else if (e.key === "Escape") this.close();
    else if (e.key === "Tab") this.close(false);
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      // Type-ahead: jump to the next part starting with that letter.
      const k = e.key.toLowerCase();
      const n = this.parts.length;
      for (let d = 1; d <= n; d++) {
        const j = (this.active + d) % n;
        if (this.parts[j].label.toLowerCase().startsWith(k)) {
          this.setActive(j);
          break;
        }
      }
    } else return;
    e.preventDefault();
  }
}

function chevron() {
  const s = document.createElement("span");
  s.className = "picker-chevron";
  s.setAttribute("aria-hidden", "true");
  s.textContent = "▾";
  return s;
}
