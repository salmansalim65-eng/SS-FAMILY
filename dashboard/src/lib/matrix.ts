import "server-only";
import { MATRIX_COMPANIES, MATRIX_HEADS, type MatrixAmount, type MatrixColumn } from "@/lib/matrix-heads";
import { projectClient } from "@/lib/projects";

const TIMEOUT_MS = 15_000;

export type { MatrixAmount, MatrixColumn };

/**
 * VISTA has no home_dashboard_matrix function: its column is built from the
 * report-card functions it already has. A card's "Year TD" column is used
 * where it has one, else its main value.
 */
const COMPOSED: Record<string, Record<string, string>> = {
  VISTA: {
    pnl: "home_dashboard_vista_pnl",
    sale: "home_dashboard_vista_sales",
    cash_bank: "home_dashboard_vista_cashbank",
    stock: "home_dashboard_vista_stock",
    orders: "home_dashboard_vista_pending_so",
    ar: "home_dashboard_vista_ageing",
  },
};

const UNIT_DEFAULT: Record<string, string> = { VISTA: "SAR", MBL: "Rs", SSA: "Rs", RMI: "Rs" };

const num = (v: unknown) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const unitOf = (v: unknown, fallback: string) => {
  const u = typeof v === "string" && v.trim() ? v.trim().slice(0, 6) : fallback;
  return u.toUpperCase() === "PKR" ? "Rs" : u;
};

function keyArgs(company: string) {
  const key = process.env[`${company}_DASHBOARD_KEY`];
  return key ? { p_key: key } : undefined;
}

/** Reads a home_dashboard_matrix() answer: {cells: {head: [{unit, value, note}]}}. */
function readMatrix(data: unknown, company: string): Record<string, MatrixAmount[]> {
  const obj = (Array.isArray(data) ? data[0] : data) as { cells?: Record<string, unknown> } | null;
  if (!obj || typeof obj !== "object" || !obj.cells || typeof obj.cells !== "object") {
    throw new Error("Unexpected answer from home_dashboard_matrix");
  }
  const cells: Record<string, MatrixAmount[]> = {};
  for (const { key } of MATRIX_HEADS) {
    const list = Array.isArray(obj.cells[key]) ? (obj.cells[key] as Record<string, unknown>[]) : [];
    cells[key] = list.flatMap((a): MatrixAmount[] => {
      const value = num(a?.value);
      if (value == null) return [];
      const note = typeof a?.note === "string" && a.note.trim() ? a.note.trim().slice(0, 20) : undefined;
      return [{ unit: unitOf(a?.unit, UNIT_DEFAULT[company] ?? "Rs"), value, ...(note ? { note } : {}) }];
    });
  }
  return cells;
}

async function composed(company: string, map: Record<string, string>) {
  const db = projectClient(company);
  const cells: Record<string, MatrixAmount[]> = {};
  const entries = Object.entries(map);
  const settled = await Promise.allSettled(
    entries.map(async ([, fn]) => {
      const { data, error } = await db.rpc(fn, keyArgs(company)).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error) throw new Error(error.message);
      return data;
    }),
  );
  let ok = 0;
  settled.forEach((s, i) => {
    const head = entries[i][0];
    if (s.status !== "fulfilled") return;
    ok++;
    const data = s.value;
    if (typeof data === "number" || typeof data === "string") {
      const v = num(data);
      cells[head] = v == null ? [] : [{ unit: UNIT_DEFAULT[company] ?? "Rs", value: v }];
      return;
    }
    const obj = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    const cols = Array.isArray(obj?.columns) ? (obj!.columns as Record<string, unknown>[]) : [];
    const ytd = cols.find((c) => typeof c?.label === "string" && /year/i.test(c.label as string));
    const v = num(ytd ? ytd.value : obj?.value);
    cells[head] = v == null ? [] : [{ unit: unitOf(obj?.unit, UNIT_DEFAULT[company] ?? "Rs"), value: v }];
  });
  if (!ok) {
    const first = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
    throw first?.reason instanceof Error ? first.reason : new Error("Failed to load");
  }
  return cells;
}

async function column(company: string): Promise<MatrixColumn> {
  try {
    if (COMPOSED[company]) return { company, cells: await composed(company, COMPOSED[company]), error: null };
    const db = projectClient(company);
    const { data, error } = await db
      .rpc("home_dashboard_matrix", keyArgs(company))
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(error.message);
    return { company, cells: readMatrix(data, company), error: null };
  } catch (e) {
    return { company, cells: {}, error: e instanceof Error ? e.message : "Failed to load" };
  }
}

/** Every company's column; one company failing never affects the rest. */
export async function computeMatrix(): Promise<MatrixColumn[]> {
  return Promise.all(MATRIX_COMPANIES.map(column));
}
