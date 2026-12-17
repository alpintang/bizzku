-- The owner set the Pro price at 19RM a month and 190RM a year.
update public.plan_prices
set amount_sen = 1900, label = 'Pro monthly'
where code = 'monthly';

update public.plan_prices
set amount_sen = 19000, label = 'Pro yearly (two months free)'
where code = 'yearly';
