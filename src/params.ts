import type { ScadParameter } from "./protocol";
import { FIELD_HINTS, hidePopovers, infoButton } from "./illustrations";

export type Value = number | string | boolean | number[];

/** Format a value as an OpenSCAD literal for -D name=value. */
export function scadLiteral(v: Value): string {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "0";
  if (Array.isArray(v)) return `[${v.map((x) => scadLiteral(x)).join(",")}]`;
  // OpenSCAD string escapes: \\ \" \n \t \r
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`;
}

export function sameValue(a: Value, b: Value) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Only the parameters that differ from the file's defaults. */
export function definesFor(params: ScadParameter[], values: Record<string, Value>): string[] {
  return params
    .filter((p) => p.name in values && !sameValue(values[p.name], p.initial as Value))
    .map((p) => `${p.name}=${scadLiteral(values[p.name])}`);
}

const pretty = (s: string) => s.replace(/_/g, " ");

/**
 * Build the customizer form. Calls onChange(name, value) on edits.
 * Returns a function that re-syncs inputs from values (used by reset).
 */
export function buildForm(
  host: HTMLElement,
  params: ScadParameter[],
  values: Record<string, Value>,
  onChange: (name: string, value: Value) => void,
): () => void {
  hidePopovers();
  host.replaceChildren();
  const syncers: (() => void)[] = [];
  const groups = new Map<string, ScadParameter[]>();
  for (const p of params) {
    const g = p.group || "Parameters";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(p);
  }
  let first = true;
  for (const [group, list] of groups) {
    const det = document.createElement("details");
    det.className = "group";
    det.open = first;
    first = false;
    const sum = document.createElement("summary");
    sum.textContent = group;
    det.appendChild(sum);
    for (const p of list) det.appendChild(field(p, values, onChange, syncers));
    host.appendChild(det);
  }
  return () => syncers.forEach((s) => s());
}

function field(
  p: ScadParameter,
  values: Record<string, Value>,
  onChange: (name: string, value: Value) => void,
  syncers: (() => void)[],
): HTMLElement {
  const hint = FIELD_HINTS[p.name] ?? {};
  const row = document.createElement("div");
  row.className = "field";
  const id = `p_${p.name}`;
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = hint.label ?? pretty(p.name);
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "reset";
  reset.title = p.resetTitle ?? `Reset to default (${String(p.initial)})`;
  reset.setAttribute("aria-label", reset.title);
  reset.textContent = "↺";
  const head = document.createElement("div");
  head.className = "field-head";
  head.append(label);
  const helpText = [p.caption, hint.note].filter(Boolean).join(" ");
  if (helpText) head.append(infoButton(helpText));
  const spacer = document.createElement("span");
  spacer.className = "spacer";
  head.append(spacer, reset);
  row.appendChild(head);

  const markChanged = () => row.classList.toggle("changed", !sameValue(values[p.name], p.initial as Value));
  const live: ((v: Value) => void)[] = []; // redraw on every change, including while dragging
  const set = (v: Value) => {
    values[p.name] = v;
    markChanged();
    live.forEach((f) => f(v));
    onChange(p.name, v);
  };

  // live drawing above the control
  if (hint.draw) {
    const fig = document.createElement("figure");
    fig.className = "figure";
    const cap = document.createElement("figcaption");
    live.push((v) => {
      fig.replaceChildren(hint.draw!(v));
      if (hint.drawCaption) {
        cap.textContent = hint.drawCaption(Number(v));
        fig.append(cap);
      }
    });
    row.appendChild(fig);
  }

  let control: HTMLElement;
  let sync: () => void;
  const numericOptions = p.options?.length && p.options.every((o) => typeof o.value === "number");

  if (hint.stepper && p.type === "number" && (numericOptions || (p.min !== undefined && p.max !== undefined))) {
    const steps: number[] = numericOptions
      ? p.options!.map((o) => o.value as number)
      : Array.from({ length: Math.floor((p.max! - p.min!) / (p.step || 1)) + 1 }, (_, i) => p.min! + i * (p.step || 1));
    const wrap = document.createElement("div");
    wrap.className = "stepper-row";
    const box = document.createElement("div");
    box.className = "stepper";
    const minus = document.createElement("button");
    minus.type = "button";
    minus.textContent = "−";
    minus.setAttribute("aria-label", `Decrease ${label.textContent}`);
    const plus = document.createElement("button");
    plus.type = "button";
    plus.textContent = "+";
    plus.setAttribute("aria-label", `Increase ${label.textContent}`);
    const num = document.createElement("input");
    num.type = "number";
    num.id = id;
    num.min = String(steps[0]);
    num.max = String(steps[steps.length - 1]);
    box.append(minus, num, plus);
    const out = document.createElement("span");
    out.className = "readout";
    wrap.append(box, out);
    const idx = () => steps.findIndex((x) => x === values[p.name]);
    const go = (d: number) => {
      const i = Math.min(steps.length - 1, Math.max(0, (idx() < 0 ? 0 : idx()) + d));
      set(steps[i]);
      sync();
    };
    minus.onclick = () => go(-1);
    plus.onclick = () => go(1);
    num.onchange = () => {
      const want = Number(num.value);
      if (num.value === "" || Number.isNaN(want)) return sync();
      // snap to the nearest allowed value
      const v = steps.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
      set(v);
      sync();
    };
    sync = () => {
      const v = Number(values[p.name]);
      num.value = String(v);
      minus.disabled = v <= steps[0];
      plus.disabled = v >= steps[steps.length - 1];
      out.textContent = hint.readout ? hint.readout(v) : "";
    };
    control = wrap;
  } else if (p.options?.length) {
    const sel = document.createElement("select");
    sel.id = id;
    for (const o of p.options) {
      const opt = document.createElement("option");
      opt.value = String(o.value);
      opt.textContent = o.name;
      sel.appendChild(opt);
    }
    sel.onchange = () => {
      const o = p.options!.find((o) => String(o.value) === sel.value)!;
      set(o.value);
    };
    sync = () => (sel.value = String(values[p.name]));
    control = sel;
  } else if (p.type === "boolean") {
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "switch";
    cb.id = id;
    cb.onchange = () => set(cb.checked);
    sync = () => (cb.checked = Boolean(values[p.name]));
    control = cb;
    row.classList.add("bool");
    head.insertBefore(cb, spacer.nextSibling);
  } else if (p.type === "number" && Array.isArray(p.initial)) {
    const wrap = document.createElement("div");
    wrap.className = "vector";
    const inputs = (p.initial as number[]).map((_, i) => {
      const inp = document.createElement("input");
      inp.type = "number";
      if (p.step) inp.step = String(p.step);
      inp.onchange = () => {
        const arr = [...(values[p.name] as number[])];
        arr[i] = Number(inp.value);
        set(arr);
      };
      wrap.appendChild(inp);
      return inp;
    });
    sync = () => (values[p.name] as number[]).forEach((v, i) => (inputs[i].value = String(v)));
    control = wrap;
  } else if (p.type === "number") {
    const wrap = document.createElement("div");
    wrap.className = "number";
    const num = document.createElement("input");
    num.type = "number";
    num.id = id;
    if (p.step) num.step = String(p.step);
    else num.step = "any";
    let range: HTMLInputElement | null = null;
    if (p.min !== undefined && p.max !== undefined) {
      num.min = String(p.min);
      num.max = String(p.max);
      const track = document.createElement("div");
      track.className = "slider";
      range = document.createElement("input");
      range.type = "range";
      range.min = String(p.min);
      range.max = String(p.max);
      range.step = String(p.step ?? "any");
      range.setAttribute("aria-label", label.textContent ?? p.name);
      range.oninput = () => {
        num.value = range!.value;
        paint();
        live.forEach((f) => f(Number(range!.value)));
      };
      range.onchange = () => set(Number(range!.value));
      track.appendChild(range);
      // tick labels at whole numbers when there are only a few
      const span = p.max - p.min;
      if (span > 0 && span <= 10 && Number.isInteger(p.min) && Number.isInteger(p.max)) {
        const ticks = document.createElement("div");
        ticks.className = "ticks";
        for (let t = p.min; t <= p.max; t++) {
          const s = document.createElement("span");
          s.textContent = `${t}${hint.unit ?? ""}`;
          ticks.appendChild(s);
        }
        track.appendChild(ticks);
      }
      wrap.appendChild(track);
    }
    const chip = document.createElement("label");
    chip.className = "chip";
    chip.append(num);
    if (hint.unit) {
      const u = document.createElement("span");
      u.textContent = hint.unit;
      chip.append(u);
    }
    num.onchange = () => {
      if (num.value === "" || Number.isNaN(Number(num.value))) return sync();
      if (range) range.value = num.value;
      paint();
      set(Number(num.value));
    };
    wrap.appendChild(chip);
    // fill the slider track up to the thumb
    const paint = () => {
      if (!range) return;
      const f = (Number(range.value) - p.min!) / ((p.max! - p.min!) || 1);
      range.style.setProperty("--fill", `${(f * 100).toFixed(1)}%`);
    };
    sync = () => {
      num.value = String(values[p.name]);
      if (range) range.value = String(values[p.name]);
      paint();
    };
    control = wrap;
  } else {
    const txt = document.createElement("input");
    txt.type = "text";
    txt.id = id;
    if (p.maxLength) txt.maxLength = p.maxLength;
    txt.onchange = () => set(txt.value);
    sync = () => (txt.value = String(values[p.name]));
    control = txt;
  }

  if (p.type !== "boolean") row.appendChild(control);
  reset.onclick = () => {
    set(structuredClone(p.initial) as Value);
    sync();
  };
  const fullSync = () => {
    sync();
    live.forEach((f) => f(values[p.name]));
    markChanged();
  };
  syncers.push(fullSync);
  fullSync();
  return row;
}
