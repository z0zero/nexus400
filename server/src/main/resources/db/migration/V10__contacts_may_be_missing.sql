-- A customer without e-mail address or phone number has none, which is something else than an empty one.
alter table customer
    alter column email drop not null,
    alter column email drop default,
    alter column phone drop not null,
    alter column phone drop default;
update customer set email = nullif(email, ''), phone = nullif(phone, '') where email = '' or phone = '';
alter table customer
    add constraint customer_email_not_empty check (email <> ''),
    add constraint customer_phone_not_empty check (phone <> '');
