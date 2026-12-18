/** The heads of the group matrix, top to bottom. */
export const MATRIX_HEADS = [
  { key: "pnl", label: "P&L (YTD)" },
  { key: "sale", label: "Sale (YTD)" },
  { key: "cash_bank", label: "Bank + Cash" },
  { key: "stock", label: "Stock" },
  { key: "orders", label: "Order in hand" },
  { key: "donation", label: "Donation (YTD)" },
  { key: "liability", label: "Liability" },
  { key: "ar", label: "A/R (receivable)" },
  { key: "ap", label: "A/P (payable)" },
  { key: "exp", label: "Exp (YTD)" },
] as const;

/** The companies across the top, left to right. */
export const MATRIX_COMPANIES = ["VISTA", "MBL", "SSA", "RMI"] as const;

export type MatrixAmount = { unit: string; value: number; note?: string };
export type MatrixColumn = {
  company: string;
  cells: Record<string, MatrixAmount[]>;
  error: string | null;
};
