import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';

export const syncHeads = sqliteTable('sync_heads', {
  userId: text('user_id').notNull(),
  kind: text('kind').notNull(),
  revision: integer('revision').notNull(),
  snapshot: text('snapshot').notNull(),
}, table => [primaryKey({ columns: [table.userId, table.kind] })]);

export const stateChunks = sqliteTable('state_chunks', {
  userId: text('user_id').notNull(),
  snapshot: text('snapshot').notNull(),
  part: integer('part').notNull(),
  payload: text('payload').notNull(),
}, table => [primaryKey({ columns: [table.userId, table.snapshot, table.part] })]);

export const syncHistory = sqliteTable('sync_history', {
  userId: text('user_id').notNull(),
  kind: text('kind').notNull(),
  revision: integer('revision').notNull(),
  snapshot: text('snapshot').notNull(),
  capturedAt: text('captured_at').notNull(),
}, table => [primaryKey({ columns: [table.userId, table.kind, table.revision] })]);
