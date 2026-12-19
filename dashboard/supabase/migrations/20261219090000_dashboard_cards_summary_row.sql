-- One table across the companies (SS, 19/12/2026): each card can name the
-- summary row it fills (Profit & loss, Sales, …); the dashboard shows those
-- rows with one column per company. Null = not in the summary.

alter table public.dashboard_cards add column if not exists summary_row text
  check (summary_row in ('pnl', 'sales', 'expenses', 'cash_bank', 'receivables', 'liabilities', 'orders', 'stock'));

update public.dashboard_cards c set summary_row = v.row
  from (values
    ('home_dashboard_mbl_pnl', 'pnl'), ('home_dashboard_mbl_sales_usd', 'sales'), ('home_dashboard_mbl_expenses', 'expenses'),
    ('home_dashboard_mbl_cashbank', 'cash_bank'), ('home_dashboard_mbl_customers_usd', 'receivables'),
    ('home_dashboard_mbl_liabilities', 'liabilities'), ('home_dashboard_mbl_orders_usd', 'orders'),
    ('home_dashboard_rmi_surplus', 'pnl'), ('home_dashboard_rmi_budget', 'expenses'), ('home_dashboard_rmi_bank', 'cash_bank'),
    ('home_dashboard_rmi_fees', 'receivables'), ('home_dashboard_rmi_liabilities', 'liabilities'),
    ('home_dashboard_vista_pnl', 'pnl'), ('home_dashboard_vista_sales', 'sales'), ('home_dashboard_vista_cashbank', 'cash_bank'),
    ('home_dashboard_vista_ageing', 'receivables'), ('home_dashboard_vista_pending_so', 'orders'), ('home_dashboard_vista_stock', 'stock'),
    ('home_dashboard_bank_aed', 'cash_bank'), ('home_dashboard_bank_pkr', 'cash_bank'),
    ('home_dashboard_balances_uae', 'receivables'), ('home_dashboard_balances_pk', 'receivables')
  ) as v(fn, row)
 where c.table_name = v.fn and c.is_active and c.summary_row is null;
