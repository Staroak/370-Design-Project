// Environment helpers for the social collector.
// Loaded by collect.mjs and schedule.mjs; never prints secrets.
import { existsSync } from 'node:fs';

const envPath = '.env';
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

export function getEnv(name, fallback = undefined) {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

export function mysqlConfig() {
  return {
    host: getEnv('MYSQL_HOST', 'localhost'),
    port: Number(getEnv('MYSQL_PORT', '3306')),
    user: getEnv('MYSQL_USER', 'root'),
    password: getEnv('MYSQL_PASSWORD', ''),
    database: getEnv('MYSQL_DATABASE', 'design_project_370'),
  };
}

export function defaultProvider() {
  return getEnv('SOCIAL_PROVIDER', 'fixture');
}

export function defaultBudgetUsd() {
  return Number(getEnv('SOCIAL_BUDGET_USD', '5'));
}

export function ownedHandles() {
  return new Set(String(getEnv('X_OWNED_HANDLES', 'mtbtournaments'))
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean));
}

