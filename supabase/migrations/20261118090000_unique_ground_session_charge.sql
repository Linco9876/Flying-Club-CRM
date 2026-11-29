create unique index if not exists account_transactions_one_ground_charge on public.account_transactions(ground_session_log_id) where ground_session_log_id is not null and type = 'flight_charge';
