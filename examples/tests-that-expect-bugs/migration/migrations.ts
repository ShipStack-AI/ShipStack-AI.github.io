export const first = `
  create table subscriptions (customer text primary key, plan text not null);
  insert into subscriptions values ('ben', 'free'), ('ana', 'pro')`;

export const second = 'alter table subscriptions add column coupon text'; // nullable, so it looks harmless
