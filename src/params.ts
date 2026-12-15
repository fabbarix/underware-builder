import type { ScadParameter } from "./protocol";
import { ILLUSTRATIONS, illustrationBox } from "./illustrations";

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
  const row = document.createElement("div");
  row.className = "field";
  const id = `p_${p.name}`;
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = pretty(p.name);
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "reset";
  reset.title = `Reset to default (${String(p.initial)})`;
  reset.textContent = "↺";
  const head = document.createElement("div");
  head.className = "field-head";
  head.append(label, reset);
  row.appendChild(head);

  const markChanged = () => row.classList.toggle("changed", !sameValue(values[p.name], p.initial as Value));
  let redraw = () => {};
  const set = (v: Value) => {
    values[p.name] = v;
    markChanged();
    redraw();
    onChange(p.name, v);
  };

  let control: HTMLElement;
  let sync: () => void;

  if (p.options?.length) {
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
    cb.id = id;
    cb.onchange = () => set(cb.checked);
    sync = () => (cb.checked = Boolean(values[p.name]));
    control = cb;
    row.classList.add("bool");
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
      range = document.createElement("input");
      range.type = "range";
      range.min = String(p.min);
      range.max = String(p.max);
      range.step = String(p.step ?? "any");
      range.oninput = () => (num.value = range!.value);
      range.onchange = () => set(Number(range!.value));
      wrap.appendChild(range);
    }
    num.onchange = () => {
      if (num.value === "" || Number.isNaN(Number(num.value))) return sync();
      if (range) range.value = num.value;
      set(Number(num.value));
    };
    wrap.appendChild(num);
    sync = () => {
      num.value = String(values[p.name]);
      if (range) range.value = String(values[p.name]);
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

  const ill = ILLUSTRATIONS[p.name];
  if (ill) {
    // A live drawing on the right replaces the text help, which pops over on hover.
    const { box, update } = illustrationBox(p.name, values[p.name], p.caption);
    redraw = () => update(values[p.name]);
    control.addEventListener("input", (e) => {
      const t = e.target as HTMLInputElement;
      if (t.type === "range" || t.type === "number") update(Number(t.value));
    });
    const line = document.createElement("div");
    line.className = "illus-row";
    line.append(control, box);
    row.appendChild(line);
    row.classList.add("has-illus");
  } else row.appendChild(control);
  if (p.caption && !ill) {
    const help = document.createElement("div");
    help.className = "help";
    help.textContent = p.caption;
    row.appendChild(help);
  }
  reset.onclick = () => {
    set(structuredClone(p.initial) as Value);
    sync();
  };
  const fullSync = () => {
    sync();
    redraw();
    markChanged();
  };
  syncers.push(fullSync);
  fullSync();
  return row;
}
