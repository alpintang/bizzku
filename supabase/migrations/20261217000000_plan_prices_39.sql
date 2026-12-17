-- Pro is now 39RM a month and 390RM a year (two months free).
update public.plan_prices
set amount_sen = 3900, label = 'Pro monthly'
where code = 'monthly';

update public.plan_prices
set amount_sen = 39000, label = 'Pro yearly (two months free)'
where code = 'yearly';
