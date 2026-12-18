/** The heads of the group matrix, top to bottom. */
export const MATRIX_HEADS = [
  { key: "pnl_month", label: "P&L", period: "This month" },
  { key: "pnl_ytd", label: "P&L", period: "Year to date" },
  { key: "sale_month", label: "Sale", period: "This month" },
  { key: "sale_ytd", label: "Sale", period: "Year to date" },
  { key: "cash_bank", label: "Bank + Cash", period: null },
  { key: "stock", label: "Stock", period: null },
  { key: "orders", label: "Order in hand", period: null },
  { key: "donation_month", label: "Donation", period: "This month" },
  { key: "donation_ytd", label: "Donation", period: "Year to date" },
  { key: "liability", label: "Liability", period: null },
  { key: "ar", label: "A/R (receivable)", period: null },
  { key: "ap", label: "A/P (payable)", period: null },
  { key: "exp_month", label: "Exp", period: "This month" },
  { key: "exp_ytd", label: "Exp", period: "Year to date" },
] as const;

/** The companies across the top, left to right. */
export const MATRIX_COMPANIES = ["VISTA", "MBL", "SSA", "RMI"] as const;

export type MatrixAmount = { unit: string; value: number; note?: string };
export type MatrixColumn = {
  company: string;
  cells: Record<string, MatrixAmount[]>;
  error: string | null;
};
