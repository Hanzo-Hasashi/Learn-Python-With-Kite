import { readFile } from 'node:fs/promises';
import postgres from 'postgres';

const connectionString = (process.env.MIGRATION_DATABASE_URL || '').trim();
if (!connectionString) {
  throw new Error('MIGRATION_DATABASE_URL is required to seed Supabase reference data.');
}

const lessons = JSON.parse(await readFile(new URL('../data/lessons.json', import.meta.url), 'utf8'));
const plans = JSON.parse(await readFile(new URL('../data/plans.json', import.meta.url), 'utf8'));

const sql = postgres(connectionString, {
  max: 1,
  prepare: false,
  ssl: 'require',
  connect_timeout: 10,
});

try {
  await sql.begin(async (transaction) => {
    for (const plan of plans) {
      await transaction`insert into subscription_plans
        (id, name, display_price, amount, currency, period, premium, summary, features_json, active, sort_order, updated_at)
        values (${plan.id}, ${plan.name}, ${plan.display_price}, ${plan.amount}, ${plan.currency}, ${plan.period},
          ${plan.premium}, ${plan.summary}, ${JSON.stringify(plan.features)}, true, ${plan.sort_order}, now())
        on conflict (id) do nothing`;
    }

    for (const [id, title, description, content, order, premium, xpReward] of lessons) {
      await transaction`insert into lessons
        (id, title, description, content, order_num, premium, xp_reward)
        values (${id}, ${title}, ${description}, ${content}, ${order}, ${premium}, ${xpReward})
        on conflict (id) do nothing`;
    }
  });
  console.log(`Seeded missing reference rows: ${plans.length} plans and ${lessons.length} lessons.`);
} finally {
  await sql.end();
}
