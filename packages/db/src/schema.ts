import { sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export type TreeStatus = "none" | "building" | "ready" | "failed";
export type InferredStatus = "none" | "pending" | "ready" | "failed";
export type HarvestStatus = "running" | "ok" | "failed";

export const papers = pgTable(
  "papers",
  {
    id: text().primaryKey(),
    latestVersion: integer("latest_version").notNull(),
    title: text().notNull(),
    authors: text().notNull(),
    abstract: text().notNull(),
    categories: text().array().notNull(),
    primaryCategory: text("primary_category").notNull(),
    license: text(),
    doi: text(),
    journalRef: text("journal_ref"),
    comments: text(),
    reportNo: text("report_no"),
    submitter: text(),
    harvestedAt: timestamp("harvested_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("papers_primary_category_idx").on(t.primaryCategory)],
);

export const paperVersions = pgTable(
  "paper_versions",
  {
    id: text()
      .notNull()
      .references(() => papers.id),
    version: integer().notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
    sourceType: text("source_type"),
    size: text(),
    treeStatus: text("tree_status").$type<TreeStatus>().notNull().default("none"),
    treeBuiltAt: timestamp("tree_built_at", { withTimezone: true }),
    treeBuilder: text("tree_builder"),
    treeSource: text("tree_source"),
    quality: real(),
    inferredStatus: text("inferred_status").$type<InferredStatus>().notNull().default("none"),
    inferredAt: timestamp("inferred_at", { withTimezone: true }),
    inferredModel: text("inferred_model"),
    inferredPrompt: text("inferred_prompt"),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.version] }),
    index("paper_versions_id_idx").on(t.id),
    index("paper_versions_v1_submitted_at_idx")
      .on(t.submittedAt)
      .where(sql`${t.version} = 1`),
  ],
);

export const harvestRuns = pgTable("harvest_runs", {
  id: serial().primaryKey(),
  fromDate: date("from_date", { mode: "string" }).notNull(),
  untilDate: date("until_date", { mode: "string" }).notNull(),
  records: integer().notNull().default(0),
  status: text().$type<HarvestStatus>().notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  error: text(),
});

export type PaperRow = typeof papers.$inferSelect;
export type PaperVersionRow = typeof paperVersions.$inferSelect;
export type HarvestRunRow = typeof harvestRuns.$inferSelect;
