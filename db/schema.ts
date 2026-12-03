import { sql } from 'drizzle-orm';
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

// cloud-runtime.mjs 的实际数据路径（SNAPSHOT_TABLE / HISTORY_TABLE）是唯一事实源。
// 原三张 sync_* 表由 backend/cloud-store.mjs 使用，必须保留；这两张补上后迁移表名集合差集才为 0。
export const studySnapshots = sqliteTable('study_snapshots', {
  kind: text('kind').notNull(),
  revision: integer('revision').notNull(),
  payload: text('payload').notNull(),
  ownerName: text('owner_name'),
}, table => [primaryKey({ columns: [table.kind] })]);

export const studyHistory = sqliteTable('study_history', {
  kind: text('kind').notNull(),
  revision: integer('revision').notNull(),
  payload: text('payload').notNull(),
  ownerName: text('owner_name'),
  capturedAt: text('captured_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, table => [primaryKey({ columns: [table.kind, table.revision] })]);
