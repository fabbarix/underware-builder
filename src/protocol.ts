export type ExportFormat = "binstl" | "3mf";

export type WorkerRequest =
  | { id: number; type: "params"; file: string }
  | { id: number; type: "render"; file: string; format: ExportFormat; defines: string[] };

export type WorkerResponse =
  | { id: number; type: "ready" }
  | { id: number; type: "log"; stream: "out" | "err"; line: string }
  | { id: number; type: "params"; parameters: ScadParameter[] }
  | { id: number; type: "rendered"; format: ExportFormat; data: ArrayBuffer; seconds: number }
  | { id: number; type: "error"; message: string };

/** One entry of OpenSCAD's customizer parameter export (--export-format param). */
export interface ScadParameter {
  name: string;
  caption?: string;
  group: string;
  type: "number" | "string" | "boolean";
  initial: number | string | boolean | number[];
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  options?: { name: string; value: number | string }[];
  /** Tooltip of the field's reset button, when its default isn't the model's (a desk plan's shared setting). */
  resetTitle?: string;
}

export interface CatalogPart {
  id: string;
  file: string;
  label: string;
  heavy: boolean;
  /** Customizer parameter names, from npm run setup. */
  params?: string[];
}
